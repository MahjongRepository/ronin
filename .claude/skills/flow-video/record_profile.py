#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.12"
# dependencies = ["msgpack==1.2.4", "playwright==1.63.0", "python-xlib==0.33", "websockets==17.4"]
# ///
import argparse
import base64
import contextlib
import gzip
import json
import random
import re
import secrets
import sys
import time
import uuid
from collections.abc import Callable, Iterator
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import msgpack
from playwright.sync_api import Browser, BrowserContext, CDPSession, Page, WebSocketRoute, sync_playwright
from record import (
    BASE_URL,
    BOARD_READY,
    GAME_PORT,
    Child,
    Clock,
    Frontends,
    StackError,
    build_servers,
    check_alive,
    enter_lobby_as_guest,
    owned_children,
    parse_size,
    poll,
    run_command,
    run_step,
    running_stack,
)
from record_bot_game import (
    BOT_NAMES,
    Event,
    Key,
    Observer,
    check_game,
    create_game,
    describe_source,
    find_bot,
    observing,
    parse_rounds,
    read_event,
    sharing_bot_logs,
    start_bot,
)
from summarize_profile import EVENT_START, MAIN_THREAD, METADATA_START, read_lines, summarize

TRACE_CATEGORIES = (
    "blink.user_timing",
    "devtools.timeline",
    "disabled-by-default-devtools.timeline",
    "disabled-by-default-devtools.timeline.stack",
    "disabled-by-default-v8.cpu_profiler",
    "latencyInfo",
    "loading",
    "v8.execute",
)
INVALIDATION_CATEGORY = "disabled-by-default-devtools.timeline.invalidationTracking"
TRACE_BUFFER_KB = 2_000_000
BUFFER_REPORT_MS = 5000
TRACE_SAVE_DEADLINE_S = 600
KEPT_THREADS = {MAIN_THREAD, "CrBrowserMain", "v8:ProfEvntProc"}
THREAD_NAME = re.compile(r'"args":\{"name":"([^"]*)"\}.*"name":"thread_name"')
EVENT_THREAD = re.compile(r'"pid":(\d+),.*?"tid":(\d+)')
NOISE = re.compile(r'"dur":\d,"name":"RunTask"|"name":"(?:UpdateLayer|Layer:created|V8\.GC_MC_INCREMENTAL)"')
THREAD_CLOCK = re.compile(r',"tts":\d+')
DEVTOOLS_LIMIT_BYTES = 500_000_000
STREAM_CHUNK_BYTES = 4 * 1024 * 1024

LOBBY_HOLD_S = 5
GAME_END_HOLD_S = 5
GAME_DEADLINE_S = 2 * 60 * 60
PROBE_EVERY_MS = 200
THINK_S = (0.5, 2.5)
BUTTON_SHARE = 0.5
JOIN_DEADLINE_S = 30
LONGEST_GAP_S = 0.6
LONGEST_RESULT_S = 6.0
PING_NUMBER = 126
PONG_KIND = 108
CLIENT_RESYNC = 8
ROTATE_PANEL_BELOW_PX = 768
KEEP_EVERY_ROUND = {"tobi": False}
SERVER_TIMEOUT_PATTERN = re.compile(r'msg="(?:turn timeout, auto-|meld timeout, auto-)')

PROBE_BOARD = """function probeBoard() {
    const kinds = {
        button: ".decision-controls--open .decision-controls__action",
        tile: ".hand-tile--selectable, .hand-tile--declaring",
        confirm: ".round-end-result__confirm:not([disabled]), .seating__confirm:not([disabled])",
    };
    const options = [];
    for (const [kind, selector] of Object.entries(kinds)) {
        for (const element of document.querySelectorAll(selector)) {
            const box = element.getBoundingClientRect();
            const x = box.x + box.width / 2;
            const y = box.y + box.height / 2;
            if (element.contains(document.elementFromPoint(x, y))) {
                options.push({ kind, x, y });
            }
        }
    }
    return { options, ended: document.querySelector("a.seating__action") !== null };
}"""
MARK_AT = "([label, epochMs]) => { performance.mark(label, { startTime: epochMs - performance.timeOrigin }); }"
STORE_HANDOFF = """([gameId, wsUrl, gameTicket]) => sessionStorage.setItem(
    `game_session:${gameId}`,
    JSON.stringify({ claimId: crypto.randomUUID(), gameTicket, seatVersion: 0, wsUrl }),
)"""


@dataclass
class Tracer:
    page_cdp: CDPSession
    categories: tuple[str, ...]
    fullest: float = 0

    def start(self) -> None:
        self.page_cdp.on("Tracing.bufferUsage", self.note_usage)
        self.page_cdp.send(
            "Tracing.start",
            {
                "transferMode": "ReturnAsStream",
                "streamCompression": "gzip",
                "bufferUsageReportingInterval": BUFFER_REPORT_MS,
                "traceConfig": {
                    "recordMode": "recordAsMuchAsPossible",
                    "traceBufferSizeInKb": TRACE_BUFFER_KB,
                    "includedCategories": list(self.categories),
                    "excludedCategories": ["*"],
                },
            },
        )

    def note_usage(self, usage: dict[str, Any]) -> None:
        self.fullest = max(self.fullest, usage.get("percentFull", 0))

    def save(self, page: Page, target: Path) -> None:
        completed: list[dict[str, Any]] = []
        self.page_cdp.once("Tracing.tracingComplete", lambda result: completed.append(result))
        self.page_cdp.send("Tracing.end")

        deadline = time.monotonic() + TRACE_SAVE_DEADLINE_S
        while not completed:
            if time.monotonic() > deadline:
                raise StackError(f"Chrome did not hand the trace over in {TRACE_SAVE_DEADLINE_S} s")

            page.wait_for_timeout(100)

        stream = completed[0]["stream"]
        with target.open("wb") as out:
            while True:
                chunk = self.page_cdp.send("IO.read", {"handle": stream, "size": STREAM_CHUNK_BYTES})
                data = chunk["data"]
                out.write(base64.b64decode(data) if chunk.get("base64Encoded") else data.encode())
                if chunk["eof"]:
                    break

        self.page_cdp.send("IO.close", {"handle": stream})
        if completed[0]["dataLossOccurred"]:
            raise StackError(f"Chrome dropped events, so {target} is incomplete: raise TRACE_BUFFER_KB")


def trim_trace(raw: Path, target: Path) -> int:
    """trim_trace keeps what the main threads did, so DevTools can open a whole game, and returns the unpacked size."""
    kept: set[tuple[str, str]] = set()
    size = 0
    with gzip.open(target, "wt") as out:
        separator = '{"traceEvents":[\n'
        lines = read_lines(raw)
        for line in lines:
            if not line.startswith(EVENT_START):
                continue

            event, metadata_start, metadata = line.partition(METADATA_START)
            thread = EVENT_THREAD.search(event, event.rfind('"pid":'))
            if thread is None:
                raise StackError(f"an event of {raw} names no thread: {event[:200]}")

            name = THREAD_NAME.search(event)
            if name is not None and name[1] in KEPT_THREADS:
                kept.add(thread.groups())

            if name is not None or (thread.groups() in kept and NOISE.search(event) is None):
                size += out.write(separator + THREAD_CLOCK.sub("", event.rstrip().removesuffix(",")))
                separator = ",\n"

            if metadata_start:
                size += out.write(METADATA_START + metadata + "".join(lines))
                return size

    raise StackError(f"{raw} ends before its metadata")


@dataclass
class RandomPlayer:
    page: Page
    chance: random.Random
    act_at: float | None = None
    clicks: dict[str, int] = field(default_factory=dict)

    def step(self) -> bool:
        """step answers what the seat owes with a random legal click once its thinking time is over; True at the end."""
        board = self.page.evaluate(PROBE_BOARD)
        if not board["options"]:
            self.act_at = None
            return board["ended"]

        if self.act_at is None:
            self.act_at = time.monotonic() + self.chance.uniform(*THINK_S)
        elif time.monotonic() >= self.act_at:
            self.act_at = None
            self.click(board["options"])

        return False

    def click(self, options: list[dict[str, Any]]) -> None:
        by_kind = {kind: [option for option in options if option["kind"] == kind] for kind in ("button", "tile")}
        candidates = options
        if by_kind["button"] and by_kind["tile"]:
            candidates = by_kind["button" if self.chance.random() < BUTTON_SHARE else "tile"]

        option = self.chance.choice(candidates)
        self.page.mouse.click(option["x"], option["y"])
        self.clicks[option["kind"]] = self.clicks.get(option["kind"], 0) + 1


@dataclass(frozen=True)
class ServerMessage:
    body: bytes
    gap_s: float
    deal: str | None


def read_event_record(body: bytes) -> dict[int, Any]:
    return msgpack.unpackb(body, strict_map_key=False)


def read_recorded_game(har: Path, rounds: int) -> tuple[str, list[ServerMessage]]:
    """read_recorded_game takes the game id and what the server sent in the first rounds, its long waits cut."""
    entries = json.loads(har.read_text())["log"]["entries"]
    game = next(
        (
            entry
            for entry in entries
            if "/ws/" in entry["request"]["url"]
            and "/play/" not in entry["request"]["url"]
            and not entry["request"]["url"].endswith("/ws/lobby")
        ),
        None,
    )
    if game is None:
        raise StackError(f"{har} holds no game socket: record one with the hanchan scenario")

    messages: list[ServerMessage] = []
    deals = 0
    finished = 0
    previous_at: float | None = None
    longest_gap_s = LONGEST_GAP_S
    for sent in game["_webSocketMessages"]:
        body = base64.b64decode(sent["data"])
        record = read_event_record(body)
        if sent["type"] != "receive" or record.get(PONG_KIND) == "pong":
            continue

        kind = record.get(Key.EVENT_TYPE)
        deals += kind == Event.ROUND_STARTED
        if deals > rounds:
            break

        gap_s = 0 if previous_at is None else min((sent["time"] - previous_at) / 1000, longest_gap_s)
        deal = read_event(record)[2] if kind == Event.ROUND_STARTED else None
        messages.append(ServerMessage(body=body, gap_s=gap_s, deal=deal))
        finished += kind == Event.ROUND_END
        previous_at = sent["time"]
        longest_gap_s = LONGEST_RESULT_S if kind == Event.ROUND_END else LONGEST_GAP_S

    if finished < rounds:
        raise StackError(f"the first game socket of {har} holds {finished} whole rounds, not {rounds}")

    return game["request"]["url"].rsplit("/", 1)[-1], messages


@dataclass
class RecordedServer:
    socket: WebSocketRoute | None = None
    joined: bool = False
    lost_step: bool = False

    def accept(self, socket: WebSocketRoute) -> None:
        self.socket = socket
        socket.on_message(self.answer)

    def answer(self, body: str | bytes) -> None:
        message = read_event_record(body) if isinstance(body, bytes) else {}
        number = message.get(PING_NUMBER)
        self.lost_step |= message.get(Key.EVENT_TYPE) == CLIENT_RESYNC
        if number is None:
            self.joined = True
        elif self.socket is not None:
            self.socket.send(msgpack.packb({PONG_KIND: "pong", PING_NUMBER: number}))


@dataclass(frozen=True)
class Stage:
    page: Page
    tracer: Tracer
    stack: list[Child]
    run_dir: Path
    internal_secret: str
    seed: int
    game: Path | None
    rounds: int


def build_readable_frontends(root: Path, run_dir: Path) -> Frontends:
    frontends = Frontends(lobby=run_dir / "frontends/lobby", game=run_dir / "frontends/game_v2")
    for app, target in (("lobby", frontends.lobby), ("game_v2", frontends.game)):
        command = ["npx", "vite", "build", "--mode", "development", "--minify", "false", "--outDir", str(target)]
        run_step(
            ["env", "NODE_ENV=production", *command, "--emptyOutDir"],
            cwd=root / "frontend" / app,
            log=run_dir / "build.log",
        )

    return frontends


@contextlib.contextmanager
def recording_context(browser: Browser, size: tuple[int, int], har: Path) -> Iterator[BrowserContext]:
    context = browser.new_context(viewport={"width": size[0], "height": size[1]}, locale="en-US", record_har_path=har)
    try:
        yield context
    finally:
        context.close()


def mark_new_deals(page: Page, observer: Observer, marked: int) -> int:
    events = observer.events
    seen = len(events)
    for event in events[marked:seen]:
        if event.kind == "deal":
            page.evaluate(MARK_AT, [event.detail, event.at * 1000])
            print(f"deal: {event.detail}", flush=True)

    return seen


def count_server_timeouts(stack: list[Child]) -> int:
    game_log = next(child.log for child in stack if child.name == "game server")
    return len(SERVER_TIMEOUT_PATTERN.findall(game_log.read_text(errors="replace")))


def profile_lobby(stage: Stage) -> list[str]:
    stage.tracer.start()
    enter_lobby_as_guest(stage.page, Clock())
    stage.page.wait_for_timeout(LOBBY_HOLD_S * 1000)
    return [f"A new guest's first visit: login page, guest login, home page, then {LOBBY_HOLD_S} s idle."]


def profile_hanchan(stage: Stage) -> list[str]:
    page = stage.page
    bot = find_bot()
    enter_lobby_as_guest(page, Clock())
    guest = page.evaluate("async () => (await (await fetch('/api/lobby/session')).json()).user.username")

    game_id = str(uuid.uuid4())
    names = (guest, *BOT_NAMES[:3])
    tickets = {name: secrets.token_urlsafe(24) for name in names}
    ws_url = f"ws://localhost:{GAME_PORT}/ws/{game_id}"
    player = RandomPlayer(page=page, chance=random.Random(stage.seed))

    with sharing_bot_logs(bot), owned_children() as owned:
        create_game(game_id, tickets, stage.internal_secret, rules=KEEP_EVERY_ROUND)
        page.evaluate(STORE_HANDOFF, [game_id, ws_url, tickets[guest]])
        bots = [
            start_bot(owned, bot, name=name, game_id=game_id, ticket=tickets[name], logs=stage.run_dir)
            for name in names[1:]
        ]

        stage.tracer.start()
        started_at = time.time()
        page.goto(f"{BASE_URL}/play/{game_id}", wait_until="commit")
        with observing(f"{ws_url}/observe") as observer:
            poll(page, BOARD_READY, timeout_s=60)
            marked = 0
            while not player.step():
                page.wait_for_timeout(PROBE_EVERY_MS)
                check_alive(stage.stack)
                check_game(observer, bots, started_at)
                marked = mark_new_deals(page, observer, marked)
                if time.time() - started_at > GAME_DEADLINE_S:
                    raise StackError(f"the game was not over after {GAME_DEADLINE_S} s")

            page.wait_for_timeout(GAME_END_HOLD_S * 1000)
            events = list(observer.events)

    if not any(event.kind == "game end" for event in events):
        raise StackError("the page left the board, but the server never ended the game")

    kinds = [event.kind for event in events]
    minutes = (time.time() - started_at) / 60
    clicks = ", ".join(f"{count} {kind}" for kind, count in sorted(player.clicks.items()))
    return [
        f"A whole hanchan, {kinds.count('deal')} rounds in {minutes:.1f} min: a browser guest clicking at random "
        f"(seed {stage.seed}) against three bots at human pace, nobody busting out.",
        f"The guest clicked {clicks}; the server answered for a player {count_server_timeouts(stage.stack)} times.",
    ]


def profile_rerun(stage: Stage) -> list[str]:
    if stage.game is None:
        raise StackError("rerun needs --game, the HAR of a recorded hanchan")

    page = stage.page
    game_id, messages = read_recorded_game(stage.game, stage.rounds)
    server = RecordedServer()
    ws_url = f"ws://localhost:{GAME_PORT}/ws/{game_id}"
    page.route_web_socket(ws_url, server.accept)
    enter_lobby_as_guest(page, Clock())
    page.evaluate(STORE_HANDOFF, [game_id, ws_url, secrets.token_urlsafe(24)])

    stage.tracer.start()
    page.goto(f"{BASE_URL}/play/{game_id}", wait_until="commit")
    deadline = time.monotonic() + JOIN_DEADLINE_S
    while not server.joined:
        if time.monotonic() > deadline:
            raise StackError("the page never joined the recorded game")

        page.wait_for_timeout(50)

    due = time.monotonic()
    for message in messages:
        due += message.gap_s
        page.wait_for_timeout(max(0, due - time.monotonic()) * 1000)
        if message.deal is not None:
            page.evaluate(MARK_AT, [message.deal, time.time() * 1000])
            print(f"deal: {message.deal}", flush=True)

        server.socket.send(message.body)

    page.wait_for_timeout(LONGEST_RESULT_S * 1000)
    if server.lost_step:
        raise StackError("the page lost step with the recorded game: it was recorded with another protocol")

    if page.locator(".game-board").count() == 0:
        raise StackError("the page left the board during the recorded game")

    return [
        f"The first {stage.rounds} rounds of {stage.game} sent to the page again by a stand-in server: the same moves "
        "every run, nobody clicking, long waits cut."
    ]


SCENARIOS: dict[str, Callable[[Stage], list[str]]] = {
    "lobby": profile_lobby,
    "hanchan": profile_hanchan,
    "rerun": profile_rerun,
}


def record_profile(args: argparse.Namespace, root: Path, run_dir: Path, out_dir: Path) -> bool:
    source = describe_source(root, skip_build=False)
    print(source, flush=True)
    frontends = build_readable_frontends(root, run_dir)
    binaries = build_servers(root, run_dir)
    internal_secret = secrets.token_urlsafe(32)
    trace = out_dir / f"{args.scenario}-trace.json.gz"
    page_errors: list[str] = []

    with (
        running_stack(root, binaries, run_dir / "stack", internal_secret=internal_secret, frontends=frontends) as stack,
        sync_playwright() as playwright,
    ):
        browser = playwright.chromium.launch(channel="chromium")
        with recording_context(browser, args.size, out_dir / f"{args.scenario}.har") as context:
            page = context.new_page()
            page.on("pageerror", lambda error: page_errors.append(str(error)))
            page_cdp = context.new_cdp_session(page)
            categories = (*TRACE_CATEGORIES, *([INVALIDATION_CATEGORY] if args.restyle_causes else []))
            page_cdp.send("Emulation.setCPUThrottlingRate", {"rate": args.cpu_slowdown})
            tracer = Tracer(page_cdp, categories)
            stage = Stage(
                page=page,
                tracer=tracer,
                stack=stack,
                run_dir=run_dir,
                internal_secret=internal_secret,
                seed=args.seed,
                game=args.game,
                rounds=args.rounds,
            )
            story = SCENARIOS[args.scenario](stage)
            tracer.save(page, run_dir / "raw-trace.json.gz")

        version = browser.version
        browser.close()

    size = trim_trace(run_dir / "raw-trace.json.gz", trace)
    if size > DEVTOOLS_LIMIT_BYTES:
        story.append(f"The trace unpacks to {size / 1e6:.0f} MB, too much for DevTools to open.")

    lines = [
        source,
        *story,
        f"Chromium {version} headless at {args.size[0]}x{args.size[1]}, CPU slowed {args.cpu_slowdown}x, "
        f"trace buffer {tracer.fullest:.0%} full.",
        f"Page errors: {len(page_errors)}.",
        *page_errors,
    ]
    (out_dir / f"{args.scenario}.md").write_text("\n\n".join([*lines, summarize(trace)]))
    print("\n".join([*lines, str(trace)]), flush=True)
    return True


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Record a Chrome performance trace and a HAR of a ronin page.")
    parser.add_argument("scenario", choices=list(SCENARIOS))
    parser.add_argument("out_dir", type=Path)
    parser.add_argument("--size", type=parse_size, default=(1440, 900))
    parser.add_argument("--seed", type=int, default=0, help="of the random player's choices")
    parser.add_argument("--cpu-slowdown", type=int, default=1, help="slow the page's CPU this many times, 4 as a phone")
    parser.add_argument("--restyle-causes", action="store_true", help="also trace what made each style pass run")
    parser.add_argument("--game", type=Path, help="rerun: the HAR of the recorded hanchan")
    parser.add_argument("--rounds", type=parse_rounds, default=2, help="rerun: how many of its rounds")
    return parser.parse_args()


def main() -> int:
    args = parse_args()
    width, height = args.size
    if args.scenario != "lobby" and width < min(height, ROTATE_PANEL_BELOW_PX):
        sys.exit(f"{width}x{height} shows the panel asking to turn the phone, not the board: use {height}x{width}")

    out_dir = args.out_dir.resolve()
    return run_command(lambda root, run_dir: record_profile(args, root, run_dir, out_dir), out_dir=out_dir)


if __name__ == "__main__":
    sys.exit(main())
