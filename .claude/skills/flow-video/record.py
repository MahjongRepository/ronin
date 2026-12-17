#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.12"
# dependencies = ["playwright==1.63.0"]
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
from collections.abc import Iterator
from dataclasses import dataclass, field
from pathlib import Path

from playwright.sync_api import Browser, Page, sync_playwright

LOBBY_PORT = 8720
GAME_PORT = 8722
BASE_URL = f"http://localhost:{LOBBY_PORT}"
GAME_URL = f"http://localhost:{GAME_PORT}"
STACK_PREFIXES = ("LOBBY_", "GAME_", "AUTH_")
UNSET_VARIABLES = ("LOG_FORMAT", "APP_VERSION", "GIT_COMMIT", "PYTHONPATH")
STARTUP_DEADLINE_S = 90
STOP_DEADLINE_S = 15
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
BOARD_READY = "() => !!document.querySelector('.game-board') && document.documentElement.dataset.tileSprite === 'ready'"

LOBBY_FACTORY = """
import gzip

from app.server.app import get_app as get_lobby_app

COMPRESSED_TYPES = frozenset(
    {"text/css", "text/javascript", "application/javascript", "image/svg+xml", "application/xml", "text/xml"}
)
MINIMUM_SIZE = 1024


def accepts_gzip(scope):
    return any(name == b"accept-encoding" and b"gzip" in value for name, value in scope["headers"])


def is_compressible(message):
    headers = dict(message.get("headers", []))
    content_type = headers.get(b"content-type", b"").split(b";")[0].strip().decode().lower()
    return message["status"] == 200 and content_type in COMPRESSED_TYPES and b"content-encoding" not in headers


def compress_text(app):
    async def compressed_app(scope, receive, send):
        if scope["type"] != "http" or not accepts_gzip(scope):
            await app(scope, receive, send)
            return

        held = None
        chunks = []

        async def send_compressed(message):
            nonlocal held
            if message["type"] == "http.response.start":
                if is_compressible(message):
                    held = message
                    return

                await send(message)
                return

            if held is None or message["type"] != "http.response.body":
                await send(message)
                return

            chunks.append(message.get("body", b""))
            if message.get("more_body", False):
                return

            body = b"".join(chunks)
            if len(body) < MINIMUM_SIZE:
                await send(held)
                await send({"type": "http.response.body", "body": body})
                return

            body = gzip.compress(body, compresslevel=6)
            headers = [(name, value) for name, value in held["headers"] if name not in (b"content-length", b"vary")]
            headers += [
                (b"content-encoding", b"gzip"),
                (b"content-length", str(len(body)).encode()),
                (b"vary", b"Accept-Encoding"),
            ]
            await send({**held, "headers": headers})
            await send({"type": "http.response.body", "body": body})

        await app(scope, receive, send_compressed)

    return compressed_app


def get_app():
    return compress_text(get_lobby_app())
"""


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


@dataclass
class ModeResult:
    clock: Clock
    error: str | None = None


@dataclass
class Child:
    name: str
    process: subprocess.Popen[bytes]
    log: Path


def find_checkout() -> Path:
    result = subprocess.run(["git", "rev-parse", "--show-toplevel"], capture_output=True, text=True, check=False)
    if result.returncode != 0:
        raise StackError(f"run this from inside a ronin checkout: {result.stderr.strip()}")

    root = Path(result.stdout.strip())
    if not (root / "backend/lobby").is_dir() or not (root / "backend/game_v2").is_dir():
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

    binary = run_dir / "gameserver"
    run_step(
        ["mise", "exec", "--", "go", "build", "-C", "backend/game_v2", "-o", str(binary), "./cmd/gameserver"],
        cwd=root,
        log=log,
    )
    (run_dir / "video_lobby.py").write_text(LOBBY_FACTORY)
    return binary


def stack_environment(root: Path, run_dir: Path, data: Path) -> dict[str, str]:
    env = {
        name: value
        for name, value in os.environ.items()
        if not name.startswith(STACK_PREFIXES) and name not in UNSET_VARIABLES
    }
    replays = data / "replays"
    return {
        **env,
        "PYTHONPATH": f"{run_dir}{os.pathsep}{root / 'backend/lobby'}",
        "LOG_LEVEL": "INFO",
        "AUTH_GAME_TICKET_SECRET": secrets.token_urlsafe(32),
        "AUTH_INTERNAL_API_SECRET": secrets.token_urlsafe(32),
        "AUTH_COOKIE_SECURE": "false",
        "AUTH_DATABASE_PATH": str(data / "storage.db"),
        "LOBBY_ALLOWED_HOSTS": "localhost,127.0.0.1",
        "LOBBY_ASSETS_DIR": str(root / "frontend/lobby/dist"),
        "LOBBY_STATIC_DIR": str(root / "frontend/lobby/public"),
        "LOBBY_GAME_CLIENT_V2_DIR": str(root / "frontend/game_v2/dist"),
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
    }


def start_child(name: str, command: list[str], *, cwd: Path, env: dict[str, str], log: Path) -> Child:
    with log.open("wb") as out:
        process = subprocess.Popen(
            command,
            cwd=cwd,
            env=env,
            stdin=subprocess.DEVNULL,
            stdout=out,
            stderr=subprocess.STDOUT,
            start_new_session=True,
        )
    return Child(name=name, process=process, log=log)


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
    for path, marker in (("/login", "/lobby-assets/"), ("/play/board", "/game-assets/")):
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
def running_stack(root: Path, run_dir: Path, binary: Path, data: Path) -> Iterator[list[Child]]:
    require_free_ports()
    for directory in ("replays", "metrics", "logs/lobby", "logs/game"):
        (data / directory).mkdir(parents=True)

    env = stack_environment(root, run_dir, data)
    children: list[Child] = []
    try:
        lobby = start_child(
            "lobby",
            [
                "uv",
                "run",
                "--project",
                "backend/lobby",
                "uvicorn",
                "--factory",
                "video_lobby:get_app",
                "--host",
                "127.0.0.1",
                "--port",
                str(LOBBY_PORT),
                "--timeout-graceful-shutdown",
                "5",
                "--ws",
                "websockets-sansio",
                "--ws-per-message-deflate",
                "false",
                "--ws-ping-interval",
                "20",
                "--ws-ping-timeout",
                "20",
                "--ws-max-size",
                "8192",
            ],
            cwd=root,
            env=env,
            log=data / "lobby.out",
        )
        children.append(lobby)
        wait_healthy(lobby, f"{BASE_URL}/health", [])

        game = start_child(
            "game server", [str(binary), "-addr", f"127.0.0.1:{GAME_PORT}"], cwd=root, env=env, log=data / "game.out"
        )
        children.append(game)
        wait_healthy(game, f"{GAME_URL}/health", [lobby])

        verify_production_pages()
        print(f"stack ready: {BASE_URL} (data and logs in {data})", flush=True)
        yield children
    finally:
        previous_handler = signal.signal(signal.SIGINT, signal.SIG_IGN)
        try:
            for child in reversed(children):
                stop_child(child)
            wait_ports_released()
        finally:
            signal.signal(signal.SIGINT, previous_handler)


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


def play_guest_to_game(page: Page, clock: Clock) -> None:
    clock.mark("open /")
    page.goto(f"{BASE_URL}/", wait_until="commit")
    guest = page.locator(f'button[aria-describedby="guest-note"]{LIVE}')
    guest.wait_for(state="visible")
    clock.mark("login live", page.url)
    page.wait_for_timeout(700)
    clock.mark("guest click")
    guest.click()

    create = page.locator(f".lobby-actions:not([inert]) .lobby-create-btn{LIVE}")
    create.wait_for(state="visible")
    clock.mark("lobby live")
    page.wait_for_timeout(700)
    clock.mark("create click")
    create.click()

    picks = page.locator(f'.room-seat-pick-btn[data-pick="tsumogiri"]{LIVE}')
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
    page.wait_for_url("**/play/**", wait_until="commit")
    clock.mark("game page", page.url)
    poll(page, BOARD_READY)
    clock.mark("board ready")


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


def record_mode(browser: Browser, *, network: str, mp4: Path, size: tuple[int, int], hold_s: float) -> ModeResult:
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
            page.set_default_timeout(180_000)

            conditions = NETWORKS[network]
            if conditions is not None:
                cdp = context.new_cdp_session(page)
                cdp.send("Network.enable")
                cdp.send("Network.emulateNetworkConditions", {"offline": False, **conditions})

            result.clock = Clock()
            page.on("websocket", lambda ws: result.clock.note(f"websocket {ws.url}"))
            play_guest_to_game(page, result.clock)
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


def prepare_out_dir(out_dir: Path) -> Path:
    out_dir = out_dir.resolve()
    if out_dir.exists() and (not out_dir.is_dir() or any(out_dir.iterdir())):
        raise StackError(f"{out_dir} must not exist or must be an empty directory")

    out_dir.mkdir(parents=True, exist_ok=True)
    return out_dir


def make_run_dir(root: Path) -> Path:
    parent = root / "var/video-stack"
    parent.mkdir(parents=True, exist_ok=True)
    return Path(tempfile.mkdtemp(prefix="run-", dir=parent))


def record(args: argparse.Namespace, root: Path, run_dir: Path, out_dir: Path) -> bool:
    networks = list(NETWORKS) if "all" in args.network else list(dict.fromkeys(args.network))
    binary = build(root, run_dir, skip_frontend=args.skip_build)

    results: dict[str, ModeResult] = {}
    try:
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch()
            for network in networks:
                mp4 = out_dir / f"{args.name}-{network}.mp4"
                print(f"== {network} -> {mp4}", flush=True)
                try:
                    with running_stack(root, run_dir, binary, run_dir / network) as children:
                        results[network] = record_mode(
                            browser, network=network, mp4=mp4, size=args.size, hold_s=args.hold
                        )
                        check_alive(children)
                except StackError as err:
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
    binary = build(root, run_dir, skip_frontend=args.skip_build)
    with running_stack(root, run_dir, binary, run_dir / "serve") as children:
        print(f"serving {BASE_URL} until Ctrl+C", flush=True)
        try:
            while True:
                check_alive(children)
                time.sleep(1)
        except KeyboardInterrupt:
            print("stopping", flush=True)

    return True


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Record a ronin flow on a temporary production-build stack.")
    commands = parser.add_subparsers(dest="command", required=True)

    record_parser = commands.add_parser("record", help="record the flow once per network mode")
    record_parser.add_argument("out_dir", type=Path)
    record_parser.add_argument("--network", nargs="+", choices=[*NETWORKS, "all"], default=["slow-4g"])
    record_parser.add_argument("--name", type=parse_name, default="flow")
    record_parser.add_argument("--size", type=parse_size, default=(1280, 720))
    record_parser.add_argument("--hold", type=parse_hold, default=2.5)
    record_parser.add_argument("--skip-build", action="store_true")

    serve_parser = commands.add_parser("serve", help="run the stack in the foreground until Ctrl+C")
    serve_parser.add_argument("--skip-build", action="store_true")
    return parser.parse_args()


def main() -> int:
    args = parse_args()
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(143))

    try:
        root = find_checkout()
        require_free_ports()
        out_dir = prepare_out_dir(args.out_dir) if args.command == "record" else None
    except StackError as err:
        print(err, file=sys.stderr)
        return 2

    run_dir = make_run_dir(root)
    ok = False
    try:
        ok = record(args, root, run_dir, out_dir) if out_dir is not None else serve(args, root, run_dir)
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


if __name__ == "__main__":
    sys.exit(main())
