#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.12"
# dependencies = ["msgpack==1.2.4", "playwright==1.63.0", "python-xlib==0.33", "websockets==17.4"]
# ///
import argparse
import contextlib
import fcntl
import io
import json
import os
import re
import secrets
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request
import uuid
from collections.abc import Iterator
from dataclasses import dataclass, field
from enum import IntEnum
from itertools import pairwise
from pathlib import Path
from typing import Any

import msgpack
from playwright.sync_api import Browser, Page, sync_playwright
from record import (
    BASE_URL,
    BOARD_READY,
    GAME_PORT,
    GAME_URL,
    Child,
    StackError,
    build,
    check_alive,
    owned_children,
    parse_name,
    parse_size,
    poll,
    run_command,
    running_stack,
    start_child,
    tail,
)
from websockets.exceptions import ConnectionClosed
from websockets.sync.client import connect
from Xlib.display import Display

FPS = 60
BOT_NAMES = ("ai-akagi", "ai-tetsuya", "ai-ichihime", "ai-miki")
BOT_SETTINGS = "all_kept"
STANDARD_TABLE = {"turn_seconds": 10, "bank_seconds": 20, "hints": True}
FULLSCREEN_NOTICE_S = 9
DISPLAY_DEADLINE_S = 15
SILENT_GAME_DEADLINE_S = 90
OBSERVE_RETRY_S = 0.05
LEAD_S = 1.5
RESULT_DRAWN_S = 1
RESULT_DEADLINE_S = 60
RESULT_GONE = "document.querySelector('.round-end-result') === null"
TAIL_S = 5
DEFAULT_WANT = ("call", "riichi", "win")

WINDS = ("East", "South", "West", "North")
SUITS = "mpsz"
RED_FIVES = {16: "0m", 52: "0p", 88: "0s"}
TILE_IDS = 136
SEATS = 4
TSUMOGIRI_FLAG = 1
RIICHI_FLAG = 2
MELD_KIND_SIZES = (("chi", 21 * 64 * 3), ("pon", 34 * 36), ("added kan", 34 * 36), ("open kan", 34 * 12))
WANTED_KINDS = {
    "call": {"chi", "pon", "open kan"},
    "kan": {"open kan", "added kan", "closed kan"},
    "riichi": {"riichi"},
    "win": {"tsumo", "ron"},
}


class Key(IntEnum):
    EVENT_TYPE = 1
    PACKED_MOVE = 6
    DEALER = 10
    HONBA = 18
    PACKED_MELD = 28
    NAME = 31
    PLAYERS = 34
    ABORTIVE_REASON = 45
    RESULT_TYPE = 47
    ROUND_IN_WIND = 49
    SEAT = 50
    TILE_ID = 59
    WIND = 64
    WINNERS = 65
    WINNER_SEAT = 66


class Event(IntEnum):
    MELD = 0
    DRAW = 1
    DISCARD = 2
    ROUND_END = 4
    RIICHI_DECLARED = 5
    DORA_REVEALED = 6
    GAME_STARTED = 8
    ROUND_STARTED = 9
    GAME_END = 10


class Result(IntEnum):
    TSUMO = 0
    RON = 1
    EXHAUSTIVE_DRAW = 3
    ABORTIVE_DRAW = 4


@dataclass(frozen=True)
class TableEvent:
    at: float
    kind: str
    seat: int | None = None
    detail: str = ""


@dataclass(frozen=True)
class Round:
    start: float
    end: float
    kinds: frozenset[str]


@dataclass(frozen=True)
class Take:
    events: list[TableEvent]
    names_by_seat: dict[int, str]
    page_ready_at: float
    chosen: Round | None
    result_left_at: float


def name_tile(tile: int) -> str:
    kind = tile // 4
    return RED_FIVES.get(tile, f"{kind % 9 + 1}{SUITS[kind // 9]}")


def read_meld(packed: int) -> tuple[str, int]:
    index, seat = divmod(packed, SEATS)
    for kind, size in MELD_KIND_SIZES:
        if index < size:
            return kind, seat

        index -= size

    return "closed kan", seat


def read_round_end(record: dict[int, Any]) -> tuple[str, int | None, str]:
    match record[Key.RESULT_TYPE]:
        case Result.TSUMO:
            return "tsumo", record[Key.WINNER_SEAT], ""
        case Result.RON:
            winners = [win[Key.WINNER_SEAT] for win in record[Key.WINNERS]]
            return "ron", winners[0], f"{len(winners)} winners" if len(winners) > 1 else ""
        case Result.EXHAUSTIVE_DRAW:
            return "exhaustive draw", None, ""
        case Result.ABORTIVE_DRAW:
            return "abortive draw", None, str(record[Key.ABORTIVE_REASON])
        case unknown:
            return f"round result {unknown}", None, ""


def read_event(record: dict[int, Any]) -> tuple[str, int | None, str]:
    match record[Key.EVENT_TYPE]:
        case Event.GAME_STARTED:
            return "game start", None, ""
        case Event.ROUND_STARTED:
            place = f"{WINDS[record[Key.WIND]]} {record[Key.ROUND_IN_WIND]}, honba {record[Key.HONBA]}"
            return "deal", record[Key.DEALER], place
        case Event.DRAW:
            seat, tile = divmod(record[Key.PACKED_MOVE], TILE_IDS)
            return "draw", seat, name_tile(tile)
        case Event.DISCARD:
            flags, move = divmod(record[Key.PACKED_MOVE], SEATS * TILE_IDS)
            seat, tile = divmod(move, TILE_IDS)
            drawn = " as drawn" if flags & TSUMOGIRI_FLAG else ""
            return "riichi discard" if flags & RIICHI_FLAG else "discard", seat, name_tile(tile) + drawn
        case Event.MELD:
            return *read_meld(record[Key.PACKED_MELD]), ""
        case Event.RIICHI_DECLARED:
            return "riichi", record[Key.SEAT], ""
        case Event.DORA_REVEALED:
            return "new dora", None, name_tile(record[Key.TILE_ID])
        case Event.ROUND_END:
            return read_round_end(record)
        case Event.GAME_END:
            return "game end", None, ""
        case unknown:
            return f"event {unknown}", None, ""


@dataclass
class Observer:
    url: str
    events: list[TableEvent] = field(default_factory=list)
    names_by_seat: dict[int, str] = field(default_factory=dict)
    failure: Exception | None = None
    stopping: threading.Event = field(default_factory=threading.Event)

    def run(self) -> None:
        try:
            self.follow_game()
        except Exception as err:
            self.failure = err

    def follow_game(self) -> None:
        cursor = 0
        while not self.stopping.is_set():
            with contextlib.suppress(ConnectionClosed), connect(f"{self.url}?from={cursor}", max_size=None) as socket:
                while not self.stopping.is_set():
                    try:
                        body = socket.recv(timeout=1)
                    except TimeoutError:
                        continue

                    message = msgpack.unpackb(body)
                    self.add_message(message, arrived_at=time.time())
                    cursor = message["next"]
                    if message["ended"]:
                        return

            time.sleep(OBSERVE_RETRY_S)

    def add_message(self, message: dict[str, Any], *, arrived_at: float) -> None:
        records = msgpack.Unpacker(io.BytesIO(message["records"]), strict_map_key=False)
        for record in records:
            if record.get(Key.EVENT_TYPE) == Event.GAME_STARTED:
                self.names_by_seat = {player[Key.SEAT]: player[Key.NAME] for player in record[Key.PLAYERS]}

            if Key.EVENT_TYPE in record:
                kind, seat, detail = read_event(record)
                self.events.append(TableEvent(at=arrived_at, kind=kind, seat=seat, detail=detail))

        for sticker in message["stickers"]:
            self.events.append(TableEvent(at=arrived_at, kind="sticker", seat=sticker["seat"]))


@contextlib.contextmanager
def observing(url: str) -> Iterator[Observer]:
    observer = Observer(url)
    thread = threading.Thread(target=observer.run, daemon=True)
    thread.start()
    try:
        yield observer
    finally:
        observer.stopping.set()
        thread.join(timeout=5)


def find_bot() -> Path:
    bot_root = Path(os.environ.get("BOT_ROOT", Path.home() / "work/mahjong-bot"))
    bot = bot_root / "rust/target/release/mahjong-bot"
    if not bot.is_file():
        raise StackError(f"no bot at {bot}: set BOT_ROOT, or run `make -C {bot_root} release-bot`")

    return bot


@contextlib.contextmanager
def sharing_bot_logs(bot: Path) -> Iterator[None]:
    """sharing_bot_logs keeps a run-games, which wipes and checks the logs of every bot built there, from running."""
    lock = bot.parents[3] / "var/run-games.lock"
    lock.parent.mkdir(exist_ok=True)
    with lock.open("w") as held:
        try:
            fcntl.flock(held, fcntl.LOCK_SH | fcntl.LOCK_NB)
        except BlockingIOError as err:
            raise StackError(f"a run-games is using the bot logs beside {lock}; wait for it") from err

        yield


def start_display(owned: list[Child], size: tuple[int, int], logs: Path) -> tuple[Child, str]:
    width, height = size
    child = start_child(
        owned,
        "Xvfb",
        ["Xvfb", "-displayfd", "1", "-screen", "0", f"{width}x{height}x24", "-nolisten", "tcp", "-nocursor"],
        cwd=logs,
        env=dict(os.environ),
        log=logs / "xvfb.out",
    )
    deadline = time.monotonic() + DISPLAY_DEADLINE_S
    while time.monotonic() < deadline:
        number = re.search(r"^(\d+)\n", child.log.read_text(errors="replace"), re.MULTILINE)
        if number is not None:
            return child, f":{number[1]}"

        if child.process.poll() is not None:
            break

        time.sleep(0.1)

    raise StackError(f"Xvfb gave no display:\n{tail(child.log)}")


def park_pointer_outside_the_capture(display_name: str, screen: tuple[int, int]) -> None:
    display = Display(display_name)
    display.screen().root.warp_pointer(screen[0] - 1, screen[1] - 1)
    display.sync()
    display.close()


def open_fullscreen_page(browser: Browser, size: tuple[int, int]) -> Page:
    context = browser.new_context(no_viewport=True, locale="en-US")
    page = context.new_page()
    target = context.new_cdp_session(page).send("Target.getTargetInfo")["targetInfo"]["targetId"]
    cdp = browser.new_browser_cdp_session()
    window = cdp.send("Browser.getWindowForTarget", {"targetId": target})["windowId"]
    cdp.send("Browser.setWindowBounds", {"windowId": window, "bounds": {"windowState": "fullscreen"}})

    page.goto(f"{BASE_URL}/tools/analysis")
    page.wait_for_timeout(FULLSCREEN_NOTICE_S * 1000)
    viewport = page.evaluate("[innerWidth, innerHeight, devicePixelRatio]")
    if viewport != [*size, 1]:
        raise StackError(f"the page is {viewport} (width, height, pixel ratio) instead of {[*size, 1]}")

    return page


def start_capture(owned: list[Child], display_name: str, size: tuple[int, int], master: Path, logs: Path) -> Child:
    grab = ["-f", "x11grab", "-draw_mouse", "0", "-framerate", str(FPS), "-video_size", f"{size[0]}x{size[1]}"]
    wall_clock_times = ["-fps_mode", "passthrough", "-copyts", "-enc_time_base", "1:1000000"]
    light_encoding = ["-c:v", "libx264", "-preset", "ultrafast", "-qp", "8", "-pix_fmt", "yuv444p", "-threads", "4"]
    return start_child(
        owned,
        "ffmpeg",
        ["ffmpeg", "-hide_banner", "-nostats", "-thread_queue_size", "1024", *grab, "-i", display_name]
        + [*wall_clock_times, *light_encoding, str(master)],
        cwd=logs,
        env=dict(os.environ),
        log=logs / "ffmpeg.out",
    )


def create_game(
    game_id: str, tickets: dict[str, str], internal_secret: str, *, rules: dict[str, Any] | None = None
) -> None:
    players = [{"name": name, "user_id": name, "game_ticket": ticket} for name, ticket in tickets.items()]
    body = {
        "game_id": game_id,
        "players": players,
        "num_ai_players": 0,
        "observe_delay_seconds": 0,
        **STANDARD_TABLE,
        "rules": rules or {},
    }
    request = urllib.request.Request(
        f"{GAME_URL}/games",
        data=json.dumps(body).encode(),
        headers={"Authorization": f"Bearer {internal_secret}", "Content-Type": "application/json"},
    )
    try:
        with urllib.request.urlopen(request, timeout=10):
            pass
    except urllib.error.HTTPError as err:
        raise StackError(f"POST /games answered {err.code}: {err.read().decode(errors='replace')}") from err


def start_bot(owned: list[Child], bot: Path, *, name: str, game_id: str, ticket: str, logs: Path) -> Child:
    game_url = f"ws://localhost:{GAME_PORT}/ws/{game_id}"
    direct_join = ["--game-url", game_url, "--game-id", game_id, "--game-ticket", ticket]
    return start_child(
        owned,
        name,
        [str(bot), "--mode", "human", "--settings", BOT_SETTINGS, "--log-name", name, *direct_join],
        cwd=logs,
        env=dict(os.environ),
        log=logs / f"{name}.out",
    )


def list_finished_rounds(events: list[TableEvent]) -> list[Round]:
    bounds = [i for i, event in enumerate(events) if event.kind in ("deal", "game end")]
    return [
        Round(
            start=events[first].at,
            end=events[after].at,
            kinds=frozenset(event.kind for event in events[first:after]),
        )
        for first, after in pairwise(bounds)
    ]


def has_wanted(played: Round, wanted: set[str]) -> bool:
    return all(played.kinds & WANTED_KINDS[want] for want in wanted)


def check_game(observer: Observer, bots: list[Child], started_at: float) -> None:
    if observer.failure is not None:
        raise StackError(f"the observe socket failed: {observer.failure!r}") from observer.failure

    for bot in bots:
        if bot.process.poll() not in (None, 0):
            raise StackError(f"{bot.name} exited with code {bot.process.returncode}:\n{tail(bot.log)}")

    last_sign = observer.events[-1].at if observer.events else started_at
    if time.time() - last_sign > SILENT_GAME_DEADLINE_S:
        raise StackError(f"the game sent nothing for {SILENT_GAME_DEADLINE_S} s")


def wait_for_round(
    page: Page,
    observer: Observer,
    bots: list[Child],
    recorders: list[Child],
    *,
    watched_since: float,
    wanted: set[str],
    max_rounds: int,
) -> Round | None:
    seen = 0
    while True:
        page.wait_for_timeout(200)
        check_alive(recorders)
        check_game(observer, bots, watched_since)

        rounds = list_finished_rounds(observer.events)
        for played in rounds[seen:]:
            is_deal_filmed = played.start - LEAD_S >= watched_since
            note = "" if is_deal_filmed else " (its deal came before the page)"
            print(f"round over: {', '.join(sorted(played.kinds))}{note}", flush=True)
            if is_deal_filmed and has_wanted(played, wanted):
                return played

        seen = len(rounds)
        game_ended = any(event.kind == "game end" for event in observer.events)
        if game_ended or seen >= max_rounds:
            return None


def capture_game(args: argparse.Namespace, root: Path, binaries: Path, run_dir: Path, bot: Path) -> Take:
    screen = (args.size[0] + 1, args.size[1] + 1)
    internal_secret = secrets.token_urlsafe(32)
    game_id = str(uuid.uuid4())
    tickets = {name: secrets.token_urlsafe(24) for name in BOT_NAMES}
    observe_url = f"ws://localhost:{GAME_PORT}/ws/{game_id}/observe"

    with (
        sharing_bot_logs(bot),
        running_stack(root, binaries, run_dir / "stack", internal_secret=internal_secret) as stack,
        owned_children() as owned,
        sync_playwright() as playwright,
    ):
        xvfb, display_name = start_display(owned, screen, run_dir)
        park_pointer_outside_the_capture(display_name, screen)
        browser = playwright.chromium.launch(
            headless=False,
            ignore_default_args=["--enable-automation"],
            env={**os.environ, "DISPLAY": display_name},
            args=[f"--window-size={screen[0]},{screen[1]}", "--window-position=0,0"],
        )
        page = open_fullscreen_page(browser, args.size)

        ffmpeg = start_capture(owned, display_name, args.size, run_dir / "master.mkv", run_dir)
        with observing(observe_url) as observer:
            create_game(game_id, tickets, internal_secret)
            bots = [
                start_bot(owned, bot, name=name, game_id=game_id, ticket=ticket, logs=run_dir)
                for name, ticket in tickets.items()
            ]
            started_at = time.time()
            while not observer.events:
                check_game(observer, bots, started_at)
                time.sleep(0.02)

            page.goto(f"{BASE_URL}/play/observe/{game_id}", wait_until="commit")
            poll(page, BOARD_READY, timeout_s=30)
            page_ready_at = time.time()
            print(f"watching {game_id}", flush=True)

            recorders = [*stack, xvfb, ffmpeg]
            chosen = wait_for_round(
                page,
                observer,
                bots,
                recorders,
                watched_since=page_ready_at,
                wanted=set(args.want),
                max_rounds=args.max_rounds,
            )
            page.wait_for_timeout(RESULT_DRAWN_S * 1000)
            poll(page, RESULT_GONE, timeout_s=RESULT_DEADLINE_S)
            result_left_at = time.time()
            page.wait_for_timeout(TAIL_S * 1000)
            check_alive(recorders)

        browser.close()
        return Take(
            events=observer.events,
            names_by_seat=observer.names_by_seat,
            page_ready_at=page_ready_at,
            chosen=chosen,
            result_left_at=result_left_at,
        )


def read_frame_times(video: Path) -> list[float]:
    result = subprocess.run(
        ["ffprobe", "-v", "error", "-select_streams", "v", "-show_entries", "packet=pts_time", "-of", "csv=p=0"]
        + [str(video)],
        capture_output=True,
        text=True,
        check=True,
    )
    return sorted(float(line.rstrip(",")) for line in result.stdout.split())


def encode_clip(master: Path, mp4: Path, *, first: int, after_last: int) -> None:
    cut = f"trim=start_frame={first}:end_frame={after_last},setpts=PTS-STARTPTS,fps={FPS}:start_time=0"
    subprocess.run(
        ["ffmpeg", "-loglevel", "error", "-nostdin", "-i", str(master), "-vf", f"{cut},format=yuv420p"]
        + ["-c:v", "libx264", "-preset", "slow", "-crf", "14", "-g", str(FPS), "-movflags", "+faststart", str(mp4)],
        check=True,
    )


def run_git(root: Path, *arguments: str) -> str:
    result = subprocess.run(["git", "-C", str(root), *arguments], capture_output=True, text=True, check=False)
    if result.returncode != 0:
        raise StackError(f"git {' '.join(arguments)} failed: {result.stderr.strip()}")

    return result.stdout.strip()


def describe_source(root: Path, *, skip_build: bool) -> str:
    parts = [f"Commit {run_git(root, 'log', '-1', '--format=%h %s')}"]
    behind = int(run_git(root, "rev-list", "--count", "HEAD..main"))
    if behind:
        parts.append(f"{behind} commits BEHIND the local main")

    if run_git(root, "status", "--porcelain", "--", "backend", "frontend"):
        parts.append("with uncommitted changes in backend/ or frontend/")

    if skip_build:
        parts.append("frontends from an earlier build (--skip-build), maybe of another commit")

    return "; ".join(parts) + "."


def format_events(take: Take, frames: list[float], *, source: str) -> str:
    gaps = [after - before for before, after in pairwise(frames)]
    lines = [
        source,
        f"Captured {len(frames)} frames in {frames[-1] - frames[0]:.2f} s: {len(gaps) / sum(gaps):.1f} fps, "
        f"longest gap {max(gaps) * 1000:.0f} ms.",
        "",
        "| video s | event | player | detail |",
        "|---:|---|---|---|",
    ]
    for event in take.events:
        if frames[0] <= event.at <= frames[-1]:
            player = "" if event.seat is None else take.names_by_seat[event.seat]
            lines.append(f"| {event.at - frames[0]:.2f} | {event.kind} | {player} | {event.detail} |")

    return "\n".join(lines) + "\n"


def record_bot_game(args: argparse.Namespace, root: Path, run_dir: Path, out_dir: Path) -> bool:
    bot = find_bot()
    source = describe_source(root, skip_build=args.skip_build)
    print(source, flush=True)
    binaries = build(root, run_dir, skip_frontend=args.skip_build)
    take = capture_game(args, root, binaries, run_dir, bot)

    master = run_dir / "master.mkv"
    times = read_frame_times(master)
    start, end = take.page_ready_at, times[-1]
    if take.chosen is not None:
        start, end = take.chosen.start - LEAD_S, take.result_left_at + TAIL_S

    kept = [i for i, at in enumerate(times) if start <= at <= end]
    mp4 = out_dir / f"{args.name}.mp4"
    encode_clip(master, mp4, first=kept[0], after_last=kept[-1] + 1)

    timeline = format_events(take, [times[i] for i in kept], source=source)
    (out_dir / f"{args.name}-events.md").write_text(timeline)
    print(f"{mp4}\n{timeline.splitlines()[1]}", flush=True)
    if take.chosen is None:
        wanted = ", ".join(args.want) or "a filmed deal"
        print(f"no round from its deal on had {wanted}: the video holds everything watched", file=sys.stderr)

    return take.chosen is not None


def parse_rounds(value: str) -> int:
    if not value.isdecimal() or int(value) < 1:
        raise argparse.ArgumentTypeError(f"{value!r} is not a positive whole number")

    return int(value)


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Film one round of a live game of four bots from the observe page.")
    parser.add_argument("out_dir", type=Path)
    parser.add_argument(
        "--want", nargs="*", choices=list(WANTED_KINDS), default=list(DEFAULT_WANT), help="what the round must hold"
    )
    parser.add_argument("--max-rounds", type=parse_rounds, default=12, help="give up after this many rounds")
    parser.add_argument("--name", type=parse_name, default="bot-game")
    parser.add_argument("--size", type=parse_size, default=(1440, 900))
    parser.add_argument("--skip-build", action="store_true")
    return parser.parse_args()


def main() -> int:
    args = parse_args()
    out_dir = args.out_dir.resolve()
    return run_command(lambda root, run_dir: record_bot_game(args, root, run_dir, out_dir), out_dir=out_dir)


if __name__ == "__main__":
    sys.exit(main())
