---
name: app-browser
description: This project's agent-browser recipes — run the local stack, log in to the ronin lobby, reach every page (room, live game, history, replay, storybooks) in the game client, shoot settled and targeted screenshots, and check a layout in WebKit as an iPhone. Load together with agent-browser whenever driving ronin in a browser.
allowed-tools: Bash(agent-browser:*), Bash(curl:*)
---

# Driving ronin in agent-browser

Project recipes on top of the generic `agent-browser` skill; they override it where they conflict.
Save every screenshot to `thoughts/screenshots/<topic>/` (`$T` below), smoke checks included.
Throwaway scripts go in your scratchpad (`$S` below).

## Final screenshots

Shoot as many working screenshots as the work needs, anywhere under `$T`. What the human reviews is
`$T/_final/` alone: three before/after collages, one per screen class, each the same page, data
and state before (the base commit) on top and after (the working tree) below.

| File | Screen | Game board | Lobby pages |
|---|---|---|---|
| `mobile.png` | phone | `phone-11-safari` (iPhone 11 landscape, Safari's bars shown), visual-check runner | 390x844 portrait, WebKit |
| `laptop.png` | laptop | 1440x900 | 1440x900 |
| `desktop.png` | desktop | 1920x1080 | 1920x1080 |

- Each collage shows the change's worst case (the densest state that holds the changed element), the
  whole viewport, so the change is read in context. Where the changed area is small, add one zoomed
  pair of it beside the three (`<class>-zoom.png`, cropped from the same shots); nothing else.
- `_final/` always holds the latest set only: empty it before writing a new one, so a stale collage
  never sits next to a fresh one. Rebuild all three after any change the human will look at.
- Build each with this skill's script, a title naming the screen and the state:

  ```bash
  uv run --no-project --with pillow python -I .claude/skills/app-browser/collage.py \
      $T/_final/laptop.png $T/before-1440.png $T/after-1440.png --title "1440x900 laptop, dense replay"
  ```

- The visual-check runner shoots whatever `dist-dev/` holds: run `npm run build:dev` on each side
  (base and working tree) before its shots, or both halves show the same build.
- Read all three before presenting them, and check each pair's halves differ where the change
  should show; then list the three paths with a one-line verdict each.

## Running the app

Each checkout has its own ports, so start every shell command that names one or runs
`agent-browser` with `eval "$(bin/worktree-settings.sh)"`, from the checkout's root: variables do not carry over
to the next command. It sets `$LOBBY_PORT` and the other ports, and
`$AGENT_BROWSER_SESSION`, which keeps two worktrees' agents out of each other's browser.

1. If `:$LOBBY_PORT` is already listening, the app is running — do not start a second one:
   `make run-local-server` kills whatever holds its ports. Otherwise start it with Bash
   `run_in_background: true` and leave it running across iterations; both backends run with
   `--reload` and Vite hot-reloads the frontend.
2. Wait for it: `curl -sf --retry 40 --retry-delay 1 --retry-connrefused http://localhost:$LOBBY_PORT/health`.
   If it never comes up, read the background shell's output instead of retrying; tracebacks from
   all servers land there.
3. Always open pages on the lobby, `http://localhost:$LOBBY_PORT`. It serves every page: lobby pages pull
   their scripts from the lobby's Vite (`$VITE_PORT`), and the game client under `/play/` is proxied
   from the game's Vite (`$GAME_V2_VITE_PORT`). No Vite serves a
   page you should open.

## Logging in

Every page but `/login`, `/register`, replays and storybooks redirects anonymous users to `/login`.
There is no seed; the local user `dev` / `dev-password` lives in `var/storage.db` once
registered:

```bash
eval "$(bin/worktree-settings.sh)"
agent-browser set viewport 1280 800
agent-browser open "http://localhost:$LOBBY_PORT/login"
agent-browser fill "#username" dev
agent-browser fill "#password" dev-password
agent-browser click 'form:has(#password) button[type=submit]'
agent-browser wait 1000 && agent-browser get url
```

- Set the viewport first: a new session opens at 1280×577, where the Login button sits on the fold
  and the click silently misses it.
- To play as a guest instead, open `/login` in a logged-out session and
  `agent-browser click 'button[aria-describedby="guest-note"]'`. A logged-in browser keeps its current
  identity, so each extra guest (a new `Nanashi-NNNN`) needs its own `--session`.
- Still on `/login` means the user does not exist yet: register it at `/register` the same way
  (`#username`, `#password`, `#confirm_password`), which also logs in.
- Drive a second stack (the base worktree in `frontend/AGENTS.md` *UI changes*) in its own browser, with
  `agent-browser --session "$AGENT_BROWSER_SESSION-base" …` on every command, and log in there too. Cookies
  on `localhost` are shared across ports; each worktree names its session cookie apart, but a base
  without `bin/worktree-settings.sh` uses the main checkout's name, and one of the two gets logged out.

## Reaching the pages

Take ids from the UI, never invent them. The lobby pages are the lobby app's views, routed in
`frontend/lobby/src/app/routes.ts` (terms, privacy, rules and error pages are the templates in
`backend/lobby/internal/web/templates/`); the game client routes are in `frontend/game_v2/src/index.ts` (*The game client* below). There are no test ids: select by
element id, class or `snapshot -i` refs.

- **Room:** click `.lobby-create-btn` (Custom table) on `/`. A new room seats `dev` as host, the other
  seats open. Fill each with an easy bot (`.room-seat-pick-btn[data-pick=easy]`); when they are offered is in the
  root `AGENTS.md`, Commands, `make run-local-server`.
- **Live game:** "Start game" in the room lands on `/play/<game_id>`. `dev` then counts as playing
  until that game ends, so room joins are refused and the lobby offers only the way back; that is
  the occupancy rule, not a bug.
- **Games:** `/games` lists recent games; each card's `.games-card-link` ("View replay") opens
  `/play/history/<game_id>`. Replay controls are described below.
- **Observed game:** `/play/observe/<game_id>` watches a game in progress, no login needed; `/` lists the
  games with a link to it (`.current-game a`). It shows the table's live delay behind, 5 minutes unless the room
  or the tournament was set to 0, and nothing before the game has started. To film one, use the `flow-video` skill.
- **Lobby storybook:** `/storybook` shows lobby styles in development.

## The game client

The lobby serves `frontend/game_v2/` on every game page. The pages below need no login but the live game.

- **Storybooks:** `/play/storybook` and `/play/storybook/{board,decisions,discards,hand,melds,replay,rotate,sounds,system}`.
  A board page takes its story as `?state=<key>`; its switches (offers, callout, pinned badge,
  overlay) write their own parameters into the address, so a shot's URL reproduces it. The
  decisions page runs a generated seat transcript to a labelled checkpoint, `?state=<story>`; without one it lists every story owing a decision as
  desktop boards cropped to the hand and controls. The
  look spec's anchor is `anchor_turn`, `anchor_call` and `anchor_riichi`. A story's board is the
  live game's box with its switches below, so shoot it at the viewport you are checking.
- **Live game:** start a game as in *Reaching the pages*; it lands on `/play/<game_id>`.
  A tab with no handoff recovers it (`GET /api/game-session`) and takes the seat over; the previous
  tab says it was replaced. A reload is safe: the game plays on
  without its player. Leaving through `.game-menu__leave` does not end it either: `dev` stays busy until the game ends,
  so for a fresh game use another account or restart the local stack.
  `?debug` adds the message log.
- **Replay:** `/play/history/<game_id>`, optionally with `?seat=&round=&step=` (zero-based; a
  part the replay does not hold falls back). The moves are
  `.replay-controls__move--{first,prevRound,prev,next,nextRound,last}` and `.replay-controls__play`
  (autoplay), the options `.replay-controls__option--{speed,view,hands,rounds}`, the position
  `.replay-status__position`; a replay it cannot show gets `.replay-state` instead. Keys: ArrowLeft
  and ArrowRight step, ArrowUp, ArrowDown, PageUp and PageDown change round, Home and End go to the
  ends. The address is kept on the position shown with `history.replaceState` at most once per
  500 ms, a waiting write flushed as the page hides, so read it a moment after the last move. A
  replay recorded before a format change is unsupported: for a particular case, gzip a binary fixture
  from `frontend/game_v2/src/fixtures/replays/` into
  `var/replays/<id[0:2]>/<id[2:4]>/<id>.msgpack.gz` under an id of your own and delete it afterwards. The speed and hidden hands are stored under
  `ronin.v2.replay-prefs` in `localStorage`: remove it after a session that changed them.

### Settled v2 screenshots

Turn the Animations switch off, as the gate does, so a callout or a moving tile shows its resting state.
Routes load their chunks on their own, so first wait for a visible element that proves the state
(the gate's pages name theirs in `required.visible`; the anchor call's is its countdown), then for
the tile sprite (before it lands a face shows its short name, `5m`), the face and any animation:

```bash
agent-browser set viewport 1440 900
agent-browser open "http://localhost:$LOBBY_PORT/play/storybook/decisions?state=anchor_call"
agent-browser eval 'localStorage.setItem("ronin.v2.motion", JSON.stringify({ animations: false }))'
agent-browser reload
agent-browser wait ".game-board .decision-controls__countdown"
agent-browser wait --fn "document.documentElement.dataset.tileSprite === 'ready' && document.fonts.status === 'loaded' && document.getAnimations().every(a => a.playState !== 'running' || a.effect.getTiming().iterations === Infinity)"
agent-browser screenshot $T/<name>.png
```

For a phone, use the v2 visual check's runner rather than agent-browser (Chromium only) or a
hand-written WebKit script, for any state it has a page for: it builds nothing, so build first,
then it checks the page as well as shooting it, the notch phone's insets and capture model
included, with no backend:

```bash
cd frontend/game_v2 && npm run build:dev
node scripts/visual-check/run.ts --page decisions-anchor-call --viewport phone-se-landscape --shots ../../thoughts/screenshots/<topic>
```

Names match by substring and each flag repeats; given both, a page is shot at every viewport
named, whether its page entry names it or not. A filter that matches nothing prints every page and
viewport name. A state with no page there takes the *WebKit phone check* below, on the
`"iPhone SE (3rd gen) landscape"` device (667x375), in the same order: `page.wait_for_selector`
on the state's element with `state="visible"`, then the polled settle with the sprite and face
added (`document.documentElement.dataset.tileSprite === 'ready' && document.fonts.status ===
'loaded' && ` before the animations' test).

### Targeted v2 screenshots

Shoot the changed area plus one worst case (the smallest phone, or the densest state that holds
the changed element), before and after, and nothing else: never a sweep of every viewport or
story. The runner refuses a run that names no page or viewport.

Board layout or look work (geometry, tile depth, the table's camera) is the exception: before calling it done,
self-review it zone by zone across a small matrix of window shapes, as `zone-review.md` beside this skill says,
and loop until that review finds no blocker or major.

## Screenshots

- Desktop is `agent-browser set viewport 1280 800`. The game board fills the viewport and does not
  scroll, so shoot it at the viewport size you are checking rather than a taller one.
- Lobby cards fade in with staggered animations and the styles ignore `prefers-reduced-motion`.
  Wait for them before every shot, or cards come out half transparent:

  ```bash
  agent-browser wait --fn "document.getAnimations().every(a => a.playState !== 'running' || a.effect.getTiming().iterations === Infinity)"
  agent-browser screenshot $T/<name>.png
  ```

- Read every shot. Check `agent-browser errors` after a page misbehaves; `console` is full of
  Vite and Lit dev-mode lines that mean nothing.

## WebKit phone check

`agent-browser` drives only Chromium, and iOS Safari is WebKit. Shoot phone states with a throwaway
Playwright script in the scratchpad (WebKit is already installed under `~/.cache/ms-playwright`):

```python
import os
import sys
from playwright.sync_api import sync_playwright

LOBBY = f"http://localhost:{os.environ['LOBBY_PORT']}"

SETTLED = "() => document.getAnimations().every(a => a.playState !== 'running' || a.effect.getTiming().iterations === Infinity)"


def wait_settled(page, timeout_ms=5000):
    for _ in range(timeout_ms // 100):
        if page.evaluate(SETTLED):
            return
        page.wait_for_timeout(100)
    raise TimeoutError("lobby animations still running")


with sync_playwright() as p:
    device = dict(p.devices["iPhone 13"])
    device.pop("default_browser_type")
    browser = p.webkit.launch()
    page = browser.new_context(**device).new_page()
    page.goto(f"{LOBBY}/login")
    page.fill("#username", "dev")
    page.fill("#password", "dev-password")
    page.click('form:has(#password) button[type=submit]')
    page.wait_for_url(f"{LOBBY}/")
    page.goto(f"{LOBBY}/games")
    wait_settled(page)
    page.evaluate("document.activeElement?.blur()")
    page.screenshot(path=f"{sys.argv[1]}/phone-history.png")
    browser.close()
```

Playwright's `page.screenshot()` in WebKit on Linux paints in software and flattens 3D transforms
(Playwright #21620, WebKit bug 68276): the game board's tilted table comes out as a skewed parallelogram, while iOS
Safari and WebKit's compositor draw it right. Shoot any page holding the board from the compositor instead, a
screencast frame: the visual check does this for its WebKit viewports (`scripts/visual-check/compositor.ts`,
`compositorShot(page)`, a JPEG), so a board state is best shot through it; a throwaway Node script can import that
helper. Lobby pages carry no 3D and keep `page.screenshot()`.

Settle with `page.evaluate` polling, not `page.wait_for_function(<string>)`: the lobby CSP has no
`unsafe-eval`, which a string predicate needs in WebKit. Run it outside the backend project, pinned
to the version whose browsers are installed:
`uv run --no-project --with playwright==1.66.1 python $S/phone.py $T`. Never `full_page=True`:
to show a whole page, set the viewport height to `document.documentElement.scrollHeight` and take a
normal screenshot. Delete the script once done.
