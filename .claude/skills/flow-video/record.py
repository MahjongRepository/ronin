#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.12"
# dependencies = ["playwright==1.66.1"]
# ///
import argparse
import contextlib
import math
import os
import re
import secrets
import shutil
import signal
import socket
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
from collections.abc import Callable, Iterator
from dataclasses import dataclass, field
from functools import partial
from pathlib import Path

from playwright.sync_api import Browser, Page, sync_playwright
from playwright.sync_api import Error as PlaywrightError


def read_worktree_settings() -> dict[str, str]:
    """read_worktree_settings asks the current checkout for its ports; a commit older than that script has none."""
    top = subprocess.run(["git", "rev-parse", "--show-toplevel"], capture_output=True, text=True, check=False)
    script = Path(top.stdout.strip()) / "bin/worktree-settings.sh"
    if top.returncode != 0 or not script.is_file():
        return {}

    output = subprocess.run([script], capture_output=True, text=True, check=True).stdout
    return dict(line.removeprefix("export ").split("=", 1) for line in output.splitlines())


SETTINGS = read_worktree_settings()
LOBBY_PORT = int(SETTINGS.get("VIDEO_LOBBY_PORT", "8720"))
GAME_PORT = int(SETTINGS.get("VIDEO_GAME_PORT", "8722"))
SESSION_COOKIE = f"{SETTINGS.get('AUTH_SESSION_COOKIE', 'session_id')}_video"
BASE_URL = f"http://localhost:{LOBBY_PORT}"
GAME_URL = f"http://localhost:{GAME_PORT}"
STACK_PREFIXES = ("LOBBY_", "GAME_", "AUTH_")
UNSET_VARIABLES = ("LOG_FORMAT", "APP_VERSION", "GIT_COMMIT")
STARTUP_DEADLINE_S = 90
STOP_DEADLINE_S = 15
STOP_SIGNALS = (signal.SIGINT, signal.SIGTERM, signal.SIGHUP)
PICK_DEADLINE_S = 30
NAME_PATTERN = re.compile(r"^[a-z0-9][a-z0-9-]*$")
SIZE_PATTERN = re.compile(r"^(\d+)x(\d+)$")

NETWORKS: dict[str, dict[str, float] | None] = {
    "none": None,
    "fast-4g": {"latency": 165, "downloadThroughput": 1012500, "uploadThroughput": 168750},
    "slow-4g": {"latency": 562.5, "downloadThroughput": 180000, "uploadThroughput": 84375},
    "3g": {"latency": 2000, "downloadThroughput": 50000, "uploadThroughput": 50000},
}
LIVE = ':not([disabled]):not([aria-disabled="true"])'
CREATE_HANCHAN = f".lobby-actions:not([inert]) [data-mode=hanchan] .lobby-create-btn{LIVE}"
BOARD_READY = "() => !!document.querySelector('.game-board') && document.documentElement.dataset.tileSprite === 'ready'"
OTHERS_VIEWPORT = {"width": 800, "height": 600}
STEP_TIMEOUT_MS = 60_000
OTHERS_TIMEOUT_MS = 30_000
ACCOUNT_PASSWORD = "mahjong-night"
TOURNAMENT_NAME = "Friday Night Cup"
TOURNAMENT_HOST = "Tanaka"
TOURNAMENT_PLAYER = "Sakura"
TOURNAMENT_OTHERS = ("Mori", "Kenji", "Yuki")
TOURNAMENT_JOINED = ".tournament-side:not([inert])"


class StackError(Exception):
    pass


@dataclass
class Clock:
    start: float = field(default_factory=time.monotonic)
    milestones: dict[str, float] = field(default_factory=dict)

    def mark(self, label: str, detail: str = "") -> None:
        elapsed = time.monotonic() - self.start
        self.milestones[label] = elapsed
        print(f"{elapsed:6.2f}s  {label} {detail}".rstrip(), flush=True)

    def note(self, detail: str) -> None:
        print(f"{time.monotonic() - self.start:6.2f}s    {detail}", flush=True)


type Play = Callable[[Page, Clock], None]
type Flow = Callable[[Browser], contextlib.AbstractContextManager[Play]]


@dataclass
class ModeResult:
    clock: Clock
    error: str | None = None


@dataclass
class Child:
    name: str
    process: subprocess.Popen[bytes]
    log: Path


@dataclass(frozen=True)
class Frontends:
    lobby: Path
    game: Path


def find_checkout() -> Path:
    result = subprocess.run(["git", "rev-parse", "--show-toplevel"], capture_output=True, text=True, check=False)
    if result.returncode != 0:
        raise StackError(f"run this from inside a ronin checkout: {result.stderr.strip()}")

    root = Path(result.stdout.strip())
    if not (root / "backend/lobby/cmd/lobby").is_dir() or not (root / "backend/game/cmd/gameserver").is_dir():
        raise StackError(f"{root} is not a ronin checkout")

    return root


def port_in_use(port: int) -> bool:
    for host in ("127.0.0.1", "::1"):
        family = socket.AF_INET6 if ":" in host else socket.AF_INET
        with socket.socket(family, socket.SOCK_STREAM) as probe:
            probe.settimeout(0.5)
            if probe.connect_ex((host, port)) == 0:
                return True

    return False


def require_free_ports() -> None:
    for port in (LOBBY_PORT, GAME_PORT):
        if port_in_use(port):
            raise StackError(f"port {port} is already in use; stop whatever listens there (this script never kills it)")


def run_step(command: list[str], *, cwd: Path, log: Path) -> None:
    print(f"$ {' '.join(command)}  (in {cwd})", flush=True)
    with log.open("ab") as out:
        result = subprocess.run(command, cwd=cwd, stdout=out, stderr=subprocess.STDOUT, check=False)

    if result.returncode != 0:
        raise StackError(f"{' '.join(command)} failed with exit code {result.returncode}:\n{tail(log)}")


def tail(log: Path, lines: int = 30) -> str:
    if not log.exists():
        return f"({log} was never written)"

    return "\n".join(log.read_text(errors="replace").splitlines()[-lines:])


def build(root: Path, run_dir: Path, *, skip_frontend: bool) -> Path:
    log = run_dir / "build.log"
    if not skip_frontend:
        for app in ("lobby", "game_v2"):
            run_step(["npm", "run", "build"], cwd=root / "frontend" / app, log=log)

    for entry in (root / "frontend/lobby/dist/.vite/manifest.json", root / "frontend/game_v2/dist/index.html"):
        if not entry.is_file():
            raise StackError(f"missing {entry}; build the frontends (drop --skip-build)")

    return build_servers(root, run_dir)


def build_servers(root: Path, run_dir: Path) -> Path:
    log = run_dir / "build.log"
    binaries = run_dir / "bin"
    run_step(
        [
            "mise",
            "exec",
            "--",
            "go",
            "build",
            "-C",
            "backend",
            "-o",
            f"{binaries}/",
            "./game/cmd/gameserver",
            "./lobby/cmd/lobby",
        ],
        cwd=root,
        log=log,
    )
    return binaries


def bot_binary() -> Path:
    bot_root = Path(os.environ.get("BOT_ROOT", Path.home() / "work/mahjong-bot"))
    return Path(os.environ.get("GAME_BOT_BINARY") or bot_root / "rust/target/release/ronin-bots")


def require_bot_binary() -> None:
    binary = bot_binary()
    if not binary.is_file():
        raise StackError(
            f"no server-run bots at {binary}: set GAME_BOT_BINARY or BOT_ROOT, "
            "or build them in the mahjong-bot repo with `env -C rust cargo build -p ronin-bots --release`"
        )


def stack_environment(root: Path, data: Path, internal_secret: str, frontends: Frontends) -> dict[str, str]:
    env = {
        name: value
        for name, value in os.environ.items()
        if not name.startswith(STACK_PREFIXES) and name not in UNSET_VARIABLES
    }
    replays = data / "replays"
    return {
        **env,
        "LOG_LEVEL": "INFO",
        "AUTH_INTERNAL_API_SECRET": internal_secret,
        "AUTH_COOKIE_SECURE": "false",
        "AUTH_SESSION_COOKIE": SESSION_COOKIE,
        "AUTH_DATABASE_PATH": str(data / "storage.db"),
        "LOBBY_ALLOWED_HOSTS": "localhost,127.0.0.1",
        "LOBBY_ASSETS_DIR": str(frontends.lobby),
        "LOBBY_STATIC_DIR": str(root / "frontend/lobby/public"),
        "LOBBY_GAME_CLIENT_V2_DIR": str(frontends.game),
        "LOBBY_GAME_CLIENT_URL": "/play",
        "LOBBY_LOG_DIR": str(data / "logs/lobby"),
        "LOBBY_REPLAY_DIR": str(replays),
        "LOBBY_METRICS_DB_PATH": str(data / "metrics/metrics.db"),
        "LOBBY_WS_ALLOWED_ORIGIN": BASE_URL,
        "LOBBY_GAME_SERVER_URL": GAME_URL,
        "LOBBY_GAME_SERVER_WS_URL": f"ws://localhost:{GAME_PORT}",
        "GAME_LOG_DIR": str(data / "logs/game"),
        "GAME_REPLAY_DIR": str(replays),
        "GAME_CORS_ORIGINS": BASE_URL,
        "GAME_BOT_BINARY": str(bot_binary().resolve()),
    }


@contextlib.contextmanager
def signals_deferred() -> Iterator[None]:
    received: list[int] = []
    handlers = {number: signal.getsignal(number) for number in STOP_SIGNALS}
    for number, handler in handlers.items():
        if handler != signal.SIG_IGN:
            signal.signal(number, lambda got, _: received.append(got))
    try:
        yield
    finally:
        for number, handler in handlers.items():
            signal.signal(number, handler)

    if received:
        signal.raise_signal(received[0])


@contextlib.contextmanager
def signals_ignored() -> Iterator[None]:
    handlers = {number: signal.signal(number, signal.SIG_IGN) for number in STOP_SIGNALS}
    try:
        yield
    finally:
        for number, handler in handlers.items():
            signal.signal(number, handler)


@contextlib.contextmanager
def owned_children() -> Iterator[list[Child]]:
    children: list[Child] = []
    try:
        yield children
    finally:
        with signals_ignored():
            for child in reversed(children):
                stop_child(child)


def start_child(
    owned: list[Child], name: str, command: list[str], *, cwd: Path, env: dict[str, str], log: Path
) -> Child:
    with log.open("wb") as out, signals_deferred():
        process = subprocess.Popen(
            command,
            cwd=cwd,
            env=env,
            stdin=subprocess.DEVNULL,
            stdout=out,
            stderr=subprocess.STDOUT,
            start_new_session=True,
        )
        child = Child(name=name, process=process, log=log)
        owned.append(child)
    return child


def fetch(url: str) -> tuple[int, str]:
    try:
        with urllib.request.urlopen(url, timeout=2) as response:
            return response.status, response.read().decode(errors="replace")
    except urllib.error.HTTPError as err:
        return err.code, ""


def wait_healthy(child: Child, url: str, others: list[Child]) -> None:
    deadline = time.monotonic() + STARTUP_DEADLINE_S
    while time.monotonic() < deadline:
        for watched in (child, *others):
            if watched.process.poll() is not None:
                raise StackError(f"{watched.name} exited with code {watched.process.returncode}:\n{tail(watched.log)}")

        with contextlib.suppress(OSError):
            status, _ = fetch(url)
            if status == 200:
                return

        time.sleep(0.5)

    raise StackError(f"{child.name} was not healthy at {url} after {STARTUP_DEADLINE_S} s:\n{tail(child.log)}")


def verify_production_pages() -> None:
    for path, marker in (("/login", "/lobby-assets/"), ("/play/observe/build-check", "/game-assets/")):
        try:
            status, body = fetch(f"{BASE_URL}{path}")
        except OSError as err:
            raise StackError(f"{path} failed: {err}") from err

        if status != 200 or marker not in body:
            raise StackError(
                f"{path} answered {status} without {marker}: the lobby is not serving the production build"
            )


def stop_child(child: Child) -> None:
    with contextlib.suppress(ProcessLookupError):
        os.killpg(child.process.pid, signal.SIGTERM)

    try:
        child.process.wait(timeout=STOP_DEADLINE_S)
    except subprocess.TimeoutExpired:
        print(f"{child.name} ignored SIGTERM for {STOP_DEADLINE_S} s; killing its process group", flush=True)
        with contextlib.suppress(ProcessLookupError):
            os.killpg(child.process.pid, signal.SIGKILL)
        child.process.wait(timeout=STOP_DEADLINE_S)

    with contextlib.suppress(ProcessLookupError):
        os.killpg(child.process.pid, signal.SIGKILL)


def wait_ports_released() -> None:
    deadline = time.monotonic() + STOP_DEADLINE_S
    while any(port_in_use(port) for port in (LOBBY_PORT, GAME_PORT)):
        if time.monotonic() > deadline:
            raise StackError(
                f"ports {LOBBY_PORT}/{GAME_PORT} still in use {STOP_DEADLINE_S} s after stopping the stack"
            )

        time.sleep(0.2)


@contextlib.contextmanager
def ports_released_after() -> Iterator[None]:
    try:
        yield
    finally:
        with signals_ignored():
            wait_ports_released()


@contextlib.contextmanager
def running_stack(
    root: Path,
    binaries: Path,
    data: Path,
    *,
    internal_secret: str | None = None,
    frontends: Frontends | None = None,
) -> Iterator[list[Child]]:
    require_free_ports()
    for directory in ("replays", "metrics", "logs/lobby", "logs/game"):
        (data / directory).mkdir(parents=True)

    if internal_secret is None:
        internal_secret = secrets.token_urlsafe(32)

    if frontends is None:
        frontends = Frontends(lobby=root / "frontend/lobby/dist", game=root / "frontend/game_v2/dist")

    env = stack_environment(root, data, internal_secret, frontends)
    with ports_released_after(), owned_children() as children:
        lobby = start_child(
            children,
            "lobby",
            [str(binaries / "lobby"), "-addr", f"127.0.0.1:{LOBBY_PORT}"],
            cwd=root,
            env=env,
            log=data / "lobby.out",
        )
        wait_healthy(lobby, f"{BASE_URL}/health", [])

        game = start_child(
            children,
            "game server",
            [str(binaries / "gameserver"), "-addr", f"127.0.0.1:{GAME_PORT}"],
            cwd=root,
            env=env,
            log=data / "game.out",
        )
        wait_healthy(game, f"{GAME_URL}/health", [lobby])

        verify_production_pages()
        print(f"stack ready: {BASE_URL} (data and logs in {data})", flush=True)
        yield children


def check_alive(children: list[Child]) -> None:
    for child in children:
        if child.process.poll() is not None:
            raise StackError(f"{child.name} exited with code {child.process.returncode}:\n{tail(child.log)}")


def poll(page: Page, predicate: str, timeout_s: float = 180) -> None:
    end = time.monotonic() + timeout_s
    while time.monotonic() < end:
        if page.evaluate(predicate):
            return

        page.wait_for_timeout(100)

    raise TimeoutError(predicate)


def enter_lobby_as_guest(page: Page, clock: Clock) -> None:
    clock.mark("open /")
    page.goto(f"{BASE_URL}/", wait_until="commit")
    guest = page.locator(f'button[aria-describedby="guest-note"]{LIVE}')
    guest.wait_for(state="visible")
    clock.mark("login live", page.url)
    page.wait_for_timeout(700)
    clock.mark("guest click")
    guest.click()

    page.locator(CREATE_HANCHAN).wait_for(state="visible")
    clock.mark("lobby live")


def wait_for_board(page: Page, clock: Clock) -> None:
    page.wait_for_url("**/play/**", wait_until="commit")
    clock.mark("game page", page.url)
    poll(page, BOARD_READY)
    clock.mark("board ready")


def play_guest_to_game(page: Page, clock: Clock) -> None:
    enter_lobby_as_guest(page, clock)
    page.wait_for_timeout(700)
    clock.mark("create click")
    page.locator(CREATE_HANCHAN).click()

    picks = page.locator(f'.room-seat-pick-btn[data-pick="easy"]{LIVE}')
    picks.first.wait_for(state="visible")
    clock.mark("room live")
    for n in range(1, 4):
        page.wait_for_timeout(500)
        open_seats = picks.count()
        picks.first.click()
        deadline = time.monotonic() + PICK_DEADLINE_S
        while picks.count() >= open_seats:
            if time.monotonic() > deadline:
                raise TimeoutError(f"bot pick {n}: still {open_seats} open seats after {PICK_DEADLINE_S} s")

            page.wait_for_timeout(50)
        clock.mark(f"bot {n} picked")

    start = page.locator(f".room-start-btn{LIVE}")
    start.wait_for(state="visible")
    page.wait_for_timeout(600)
    clock.mark("start click")
    start.click()
    wait_for_board(page, clock)


def open_visitor(browser: Browser) -> Page:
    page = browser.new_context(viewport=OTHERS_VIEWPORT).new_page()
    page.set_default_timeout(OTHERS_TIMEOUT_MS)
    return page


def register_account(page: Page, username: str) -> None:
    page.goto(f"{BASE_URL}/register")
    page.locator("#username").fill(username)
    page.locator("#password").fill(ACCOUNT_PASSWORD)
    page.locator("#confirm_password").fill(ACCOUNT_PASSWORD)
    page.locator(f'form:has(#confirm_password) button[type="submit"]{LIVE}').click()
    page.wait_for_url(f"{BASE_URL}/")
    page.locator(".character-picker__option").first.click()
    page.locator(CREATE_HANCHAN).wait_for(state="visible")


def create_tournament(host: Page) -> str:
    host.goto(f"{BASE_URL}/tournaments")
    host.locator(".lobby-tournaments-create").click()
    host.locator(".create-tournament input[name=name]").fill(TOURNAMENT_NAME)
    host.locator(f'.create-tournament button[type="submit"]{LIVE}').click()
    host.locator(TOURNAMENT_JOINED).wait_for(state="visible")
    return host.url


def start_tournament_table(host: Page) -> None:
    host.locator(f".tournament-start-games{LIVE}").click()
    host.locator(f'.tournament-round input[name=player][value="{TOURNAMENT_HOST}"]').uncheck()
    host.locator(f'.tournament-round button[type="submit"]{LIVE}').click()


def write_in_chat(page: Page, text: str) -> None:
    page.locator(".room-chat-input input").fill(text)
    page.locator(f'.room-chat-input button[type="submit"]{LIVE}').click()


def log_in(page: Page, clock: Clock) -> None:
    submit = page.locator(f'form:has(#password) button[type="submit"]{LIVE}')
    submit.wait_for(state="visible")
    clock.mark("login live", page.url)

    page.wait_for_timeout(700)
    page.locator("#username").press_sequentially(TOURNAMENT_PLAYER, delay=60)
    page.locator("#password").press_sequentially(ACCOUNT_PASSWORD, delay=40)

    page.wait_for_timeout(500)
    clock.mark("login click")
    submit.click()


def open_tournaments_list(page: Page, clock: Clock) -> None:
    link = page.locator('.lobby-nav-link[href="/tournaments"]')
    if not link.is_visible():
        page.locator(".lobby-account-toggle").click()
        link = page.locator('.lobby-menu-item[href="/tournaments"]')
        page.wait_for_timeout(700)

    clock.mark("tournaments click")
    link.click()


def open_tournament_from_lobby(page: Page, clock: Clock) -> None:
    clock.mark("open /login")
    page.goto(f"{BASE_URL}/login", wait_until="commit")
    log_in(page, clock)

    page.locator(CREATE_HANCHAN).wait_for(state="visible")
    clock.mark("lobby live")
    page.wait_for_timeout(1000)
    open_tournaments_list(page, clock)

    row = page.locator(".lobby-tournament-list a").first
    row.wait_for(state="visible")
    clock.mark("tournaments list")
    page.wait_for_timeout(1000)
    clock.mark("tournament click")
    row.click()


def open_tournament_from_link(page: Page, clock: Clock, tournament_url: str) -> None:
    clock.mark("open tournament link")
    page.goto(tournament_url, wait_until="commit")
    log_in(page, clock)


def play_tournament(page: Page, clock: Clock, host: Page, late_players: dict[str, Page]) -> None:
    page.locator(TOURNAMENT_JOINED).wait_for(state="visible")
    clock.mark("tournament joined", page.url)

    for name, player in late_players.items():
        page.wait_for_timeout(2000)
        player.goto(host.url)
        player.locator(TOURNAMENT_JOINED).wait_for(state="visible")
        clock.mark(f"{name} joined")

    page.wait_for_timeout(1500)
    write_in_chat(host, "Everyone is here, the first round starts now. Good luck!")
    clock.mark("host wrote")

    page.wait_for_timeout(2500)
    start_tournament_table(host)
    clock.mark("host started the game")
    wait_for_board(page, clock)


@contextlib.contextmanager
def tournament_flow(browser: Browser, *, from_link: bool) -> Iterator[Play]:
    """tournament_flow has a host and three players at work off camera, on an unthrottled network, around the player filmed."""
    with contextlib.ExitStack() as contexts:

        def enter(username: str) -> Page:
            page = open_visitor(browser)
            contexts.callback(page.context.close)
            register_account(page, username)
            return page

        enter(TOURNAMENT_PLAYER).context.close()
        host = enter(TOURNAMENT_HOST)
        tournament_url = create_tournament(host)

        early, *late = TOURNAMENT_OTHERS
        enter(early).goto(tournament_url)
        late_players = {name: enter(name) for name in late}

        def play(page: Page, clock: Clock) -> None:
            if from_link:
                open_tournament_from_link(page, clock, tournament_url)
            else:
                open_tournament_from_lobby(page, clock)

            play_tournament(page, clock, host, late_players)

        yield play


@contextlib.contextmanager
def guest_flow(_: Browser) -> Iterator[Play]:
    yield play_guest_to_game


FLOWS: dict[str, Flow] = {
    "guest": guest_flow,
    "tournament": partial(tournament_flow, from_link=False),
    "tournament-link": partial(tournament_flow, from_link=True),
}


def convert_to_mp4(webm: Path, mp4: Path) -> None:
    subprocess.run(
        [
            "ffmpeg",
            "-loglevel",
            "error",
            "-y",
            "-i",
            str(webm),
            "-c:v",
            "libx264",
            "-pix_fmt",
            "yuv420p",
            "-crf",
            "20",
            "-movflags",
            "+faststart",
            str(mp4),
        ],
        check=True,
    )


def record_mode(
    browser: Browser, play: Play, *, network: str, mp4: Path, size: tuple[int, int], hold_s: float
) -> ModeResult:
    width, height = size
    result = ModeResult(clock=Clock())
    with tempfile.TemporaryDirectory(prefix="flow-video-raw-") as raw_dir:
        context = browser.new_context(
            viewport={"width": width, "height": height},
            record_video_dir=raw_dir,
            record_video_size={"width": width, "height": height},
        )
        try:
            page = context.new_page()
            page.set_default_timeout(STEP_TIMEOUT_MS)

            conditions = NETWORKS[network]
            if conditions is not None:
                cdp = context.new_cdp_session(page)
                cdp.send("Network.enable")
                cdp.send("Network.emulateNetworkConditions", {"offline": False, **conditions})

            result.clock = Clock()
            page.on("websocket", lambda ws: result.clock.note(f"websocket {ws.url}"))
            play(page, result.clock)
            page.wait_for_timeout(int(hold_s * 1000))
            result.clock.mark("end")
        except Exception as err:
            result.error = f"{type(err).__name__}: {str(err).splitlines()[0] if str(err) else ''}"
            print(f"!! {network} failed: {result.error}", flush=True)
        finally:
            context.close()

        webms = list(Path(raw_dir).glob("*.webm"))
        if webms:
            try:
                convert_to_mp4(webms[0], mp4)
            except subprocess.CalledProcessError as err:
                result.error = result.error or f"ffmpeg exited with code {err.returncode}"

    return result


def format_timeline(results: dict[str, ModeResult]) -> str:
    labels = list(dict.fromkeys(label for result in results.values() for label in result.clock.milestones))
    header = "| milestone | " + " | ".join(results) + " |"
    rule = "|---|" + "---:|" * len(results)
    rows = [
        f"| {label} | "
        + " | ".join(
            f"{result.clock.milestones[label]:.2f}" if label in result.clock.milestones else "-"
            for result in results.values()
        )
        + " |"
        for label in labels
    ]
    status = (
        "| status | "
        + " | ".join(
            "ok" if result.error is None else f"FAILED: {result.error.replace('|', '/')}" for result in results.values()
        )
        + " |"
    )
    return "\n".join([header, rule, *rows, status])


def parse_size(value: str) -> tuple[int, int]:
    match = SIZE_PATTERN.match(value)
    if match is None:
        raise argparse.ArgumentTypeError(f"{value!r} is not WIDTHxHEIGHT")

    width, height = int(match[1]), int(match[2])
    if width <= 0 or height <= 0 or width % 2 or height % 2:
        raise argparse.ArgumentTypeError(f"{value!r}: width and height must be positive even numbers (yuv420p)")

    return width, height


def parse_hold(value: str) -> float:
    try:
        hold = float(value)
    except ValueError as err:
        raise argparse.ArgumentTypeError(f"{value!r} is not a number") from err

    if not math.isfinite(hold) or hold < 0:
        raise argparse.ArgumentTypeError(f"{value!r}: hold must be finite and >= 0")

    return hold


def parse_name(value: str) -> str:
    if NAME_PATTERN.match(value) is None:
        raise argparse.ArgumentTypeError(f"{value!r} must match {NAME_PATTERN.pattern}")

    return value


def prepare_out_dir(out_dir: Path) -> None:
    if out_dir.exists() and (not out_dir.is_dir() or any(out_dir.iterdir())):
        raise StackError(f"{out_dir} must not exist or must be an empty directory")

    out_dir.mkdir(parents=True, exist_ok=True)


def make_run_dir(root: Path) -> Path:
    parent = root / "var/video-stack"
    parent.mkdir(parents=True, exist_ok=True)
    return Path(tempfile.mkdtemp(prefix="run-", dir=parent))


def record(args: argparse.Namespace, root: Path, run_dir: Path, out_dir: Path) -> bool:
    if args.flow == "guest":
        require_bot_binary()
    flow = FLOWS[args.flow]
    networks = list(NETWORKS) if "all" in args.network else list(dict.fromkeys(args.network))
    binaries = build(root, run_dir, skip_frontend=args.skip_build)

    results: dict[str, ModeResult] = {}
    try:
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch()
            for network in networks:
                mp4 = out_dir / f"{args.name}-{network}.mp4"
                print(f"== {network} -> {mp4}", flush=True)
                try:
                    with running_stack(root, binaries, run_dir / network) as children, flow(browser) as play:
                        results[network] = record_mode(
                            browser, play, network=network, mp4=mp4, size=args.size, hold_s=args.hold
                        )
                        check_alive(children)
                except (StackError, PlaywrightError) as err:
                    print(f"!! {network} failed: {err}", flush=True)
                    failed = results.get(network, ModeResult(clock=Clock()))
                    failed.error = failed.error or f"stack: {str(err).splitlines()[0]}"
                    results[network] = failed

            browser.close()
    finally:
        if results:
            timeline = format_timeline(results)
            (out_dir / f"{args.name}-timeline.md").write_text(timeline + "\n")
            print(timeline)

    return all(result.error is None for result in results.values()) and len(results) == len(networks)


def serve(args: argparse.Namespace, root: Path, run_dir: Path) -> bool:
    binaries = build(root, run_dir, skip_frontend=args.skip_build)
    internal_secret = secrets.token_urlsafe(32)
    secret_file = run_dir / "internal-secret"
    try:
        secret_file.write_text(internal_secret)
        with running_stack(root, binaries, run_dir / "serve", internal_secret=internal_secret) as children:
            print(f"serving {BASE_URL} until Ctrl+C (internal API secret in {secret_file})", flush=True)
            try:
                while True:
                    check_alive(children)
                    time.sleep(1)
            except KeyboardInterrupt:
                print("stopping", flush=True)
    finally:
        secret_file.unlink(missing_ok=True)

    return True


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Record a ronin flow on a temporary production-build stack.")
    commands = parser.add_subparsers(dest="command", required=True)

    record_parser = commands.add_parser("record", help="record the flow once per network mode")
    record_parser.add_argument("out_dir", type=Path)
    record_parser.add_argument("--network", nargs="+", choices=[*NETWORKS, "all"], default=["slow-4g"])
    record_parser.add_argument("--flow", choices=list(FLOWS), default="guest")
    record_parser.add_argument("--name", type=parse_name, default="flow")
    record_parser.add_argument("--size", type=parse_size, default=(1280, 720))
    record_parser.add_argument("--hold", type=parse_hold, default=2.5)
    record_parser.add_argument("--skip-build", action="store_true")

    serve_parser = commands.add_parser("serve", help="run the stack in the foreground until Ctrl+C")
    serve_parser.add_argument("--skip-build", action="store_true")
    return parser.parse_args()


def run_command(command: Callable[[Path, Path], bool], *, out_dir: Path | None) -> int:
    for number in (signal.SIGTERM, signal.SIGHUP):
        if signal.getsignal(number) != signal.SIG_IGN:
            signal.signal(number, lambda got, _: sys.exit(128 + got))

    try:
        root = find_checkout()
        require_free_ports()
        if out_dir is not None:
            prepare_out_dir(out_dir)
    except StackError as err:
        print(err, file=sys.stderr)
        return 2

    run_dir = make_run_dir(root)
    ok = False
    try:
        ok = command(root, run_dir)
    except StackError as err:
        print(err, file=sys.stderr)
    except KeyboardInterrupt:
        print("interrupted", file=sys.stderr)
    finally:
        if ok:
            shutil.rmtree(run_dir)
        else:
            print(f"run data and logs kept in {run_dir}", file=sys.stderr)

    return 0 if ok else 1


def main() -> int:
    args = parse_args()
    if args.command == "serve":
        return run_command(lambda root, run_dir: serve(args, root, run_dir), out_dir=None)

    out_dir = args.out_dir.resolve()
    return run_command(lambda root, run_dir: record(args, root, run_dir, out_dir), out_dir=out_dir)


if __name__ == "__main__":
    sys.exit(main())
