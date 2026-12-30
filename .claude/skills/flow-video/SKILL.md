---
name: flow-video
description: Record a screen video of a ronin user flow (by default a new guest from opening the site to the game board) under a throttled network such as Slow 4G, on a temporary production-build stack, then cut it into frames to find flashes, layout jumps and slow steps, or to compare before/after; or film a live game of four bots from the watch page at 60 fps, with a timeline of its events, to judge motion on the board; or record a Chrome performance profile (DevTools trace and HAR) of the lobby or of a whole hanchan played in the browser against three bots. Use for "record a video", "record a bot game", "how do calls, draws or riichi move", "screen recording", "how does it load on a slow network", "find flashes/jumps", "record a Chrome profile", "profile the game page", "is the browser slow or leaking during a game", or a before/after video of a UI change.
---

# Recording a flow video

The scripts beside this file. All work from the git checkout of the current directory, so a copy of this directory
works in any checkout or worktree.

| Script | Does |
|---|---|
| `record.py record OUT_DIR [--network all \| none fast-4g slow-4g 3g] [--flow guest \| tournament \| tournament-link] [--name flow] [--size 1280x720] [--hold 2.5] [--skip-build]` | builds both frontends once, then per network mode starts a fresh lobby and game server on this checkout's video ports, opens a fresh Chromium context with Chrome's throttling profile over CDP, plays the flow, writes `OUT_DIR/<name>-<mode>.mp4`, stops the stack; finally writes `<name>-timeline.md`, every milestone's seconds side by side per mode, with a status row |
| `record.py serve [--skip-build]` | the same stack in the foreground until Ctrl+C, to explore by hand or with `agent-browser`; it prints where the internal API secret is, for the game server's own routes such as `POST /games` |
| `record_bot_game.py OUT_DIR [--want call kan riichi win] [--max-rounds 12] [--name bot-game] [--size 1440x900] [--skip-build]` | the same stack unthrottled, one game of four bots at human pace, watched live: films the first round holding everything in `--want` (default `call riichi win`; a bare `--want` takes any), from just before its deal until the page has left its result, plus 5 s (so never the game's first, dealt before the page opens), into `OUT_DIR/<name>.mp4`, and writes `<name>-events.md`: the commit, the measured frame rate and every event at its second of the video |
| `record_profile.py lobby\|hanchan OUT_DIR [--size 1440x900] [--seed 0]` | the same stack unthrottled, with readable function names: records a Chrome performance trace (`<scenario>-trace.json.gz`), a HAR with the socket's messages (`<scenario>.har`) and a summary (`<scenario>.md`) of a new guest's visit to the lobby, about 10 s, or of a whole hanchan against three bots, 15 to 20 minutes |
| `record_profile.py rerun OUT_DIR --game HAR [--rounds 2] [--cpu-slowdown 4]` | the same recording of a recorded hanchan's first rounds, sent to the page again by a stand-in server: the same moves every time, about 90 s, for a before/after |
| `summarize_profile.py TRACE` | the summary alone, from any trace saved by Chrome's tracing |
| `frames.sh VIDEO OUT_DIR [THRESHOLD]` | one PNG per visual change (ffmpeg scene detection), `index.txt` (frame → seconds) and a `sheet.png` contact sheet |

```bash
S=$(mktemp -d)
.claude/skills/flow-video/record.py record "thoughts/screenshots/guest-flow" --network all
.claude/skills/flow-video/frames.sh "thoughts/screenshots/guest-flow/flow-slow-4g.mp4" "$S/frames-slow-4g"
```

`OUT_DIR` must be new or empty; `frames.sh` refuses an existing `OUT_DIR`. Save videos under
`thoughts/screenshots/<topic>/`, frames in a scratch directory. Read `sheet.png` first, then single frames for detail.

**Prerequisites**: Linux, `uv`, Go and Node through `mise`, `make install-frontend`, ffmpeg with libx264, and the
browser of the pinned Playwright: `uv run --no-project --with playwright==1.66.1 playwright install chromium`
(the Python scripts run through `uv` themselves, PEP 723). `record.py record` with the guest flow fills the table with easy server-run bots, so it needs
the private worker `ronin-bots`: `$GAME_BOT_BINARY`, else `$BOT_ROOT/rust/target/release/ronin-bots`; without it the run stops before the build.
`record.py serve` starts without it and then offers no easy or medium bots. `record_bot_game.py` also needs Xvfb, and it and `record_profile.py hanchan` need the bot built in
`$BOT_ROOT` (default `~/work/mahjong-bot`). The bots also write logs under that repo's `var/logs`, which nothing here removes.

## The stack

- **Never record the Vite dev stack (`make run-local-server`) throttled.** Dev serves every source module as its own request, so Slow 4G
  (≈560 ms per round trip) turns the module graph into tens of seconds no player ever sees. `record.py` serves the
  `npm run build` output, like production. `--skip-build` reuses `dist/`; rebuild after any frontend change.
- **No compression.** Traefik compresses CSS, JS, SVG and XML above 1 KB with br, zstd or gzip in production, never
  HTML or JSON; the stack here runs the lobby binary without Traefik, so those transfers are larger than production's
  and a throttled mode is slower by their difference.
- **Isolated and owned.** The ports are `VIDEO_LOBBY_PORT` and `VIDEO_GAME_PORT` of `bin/worktree-settings.sh` (`:8720` and
  `:8722` on a commit without it); if one is taken, `record.py` names the port and stops, it
  never kills a listener. Each mode gets an empty database (a first visit on an empty server, no previous game in the
  lobby's lists) in a fresh `var/video-stack/run-*/` directory, fresh secrets, settings from no `.env.local` and
  production timing (no `GAME_ENVIRONMENT=local`). The run directory is removed after a clean run and kept, with its
  logs (`<mode>/lobby.out`, `<mode>/game.out`, `build.log`), after any failure; the path is printed.
- **A failed mode** (a step timing out, a server dying) is marked `FAILED` in the timeline's status row, the other
  modes still run, its partial video is kept, and the exit code is 1.

## Recording

- **A fresh browser context is a new visitor**: no cookies, no cache, no local storage. The guest flow creates a new
  `Nanashi-NNNN` each run.
- **Network modes** are Chrome DevTools' presets: `none` (loopback), `fast-4g` 165 ms / 1 MB/s down, `slow-4g`
  562.5 ms / 180 kB/s, `3g` 2 s / 50 kB/s; `all` runs the four (about 70 s of flow, plus the build and a stack start per mode). Flashes too short
  to see on `none` stretch out on `slow-4g`; `3g` exposes what has no placeholder.
- **WebSockets are partly throttled** (measured on Playwright 1.63's Chromium; other versions may differ): opening a
  socket and large frames pay the profile (socket open ≈0.6 s and a 32 kB echo ≈0.7 s on Slow 4G), but a small message
  exchange does not pay its latency each time (≈17 ms). Room actions and game messages look faster than on a real
  slow network.
- **Milestones** mark when a control turned live, each click (`guest click`, `create click`, `start click`), each bot
  pick once the open-seat count dropped (else the mode fails), the game page and `board ready` (the board in the DOM
  and the tile sprite loaded, not a measured paint).
- **Wait for live, enabled elements**, never just visible ones: the selectors carry
  `:not([disabled]):not([aria-disabled="true"])` and skip `[inert]` containers, because previews and placeholders draw
  the same buttons disabled before the app or the server confirms them.
- **Human pauses** (0.5–0.7 s before each click) keep the video watchable. Keep them identical between runs you compare,
  and subtract them when quoting durations.
- **Polling, not `wait_for_function(<string>)`**: the lobby CSP has no `unsafe-eval`; `poll()` uses `page.evaluate`.
- **Flows** (`--flow`): `guest`, a new guest's own table with bots; `tournament`, a registered player's login, the tournaments
  list, the wait and the game the host starts; `tournament-link`, the same from the shared link. The host and three other players
  act in unfilmed, unthrottled contexts, so the tournament flows need no bots; for a phone add `--size 390x844`.
- **Another flow**: copy this directory to the scratchpad and replace `play_guest_to_game`; run the copy from the
  checkout. Take selectors from the source (`frontend/lobby/src/**/ui.ts`, routes in `frontend/lobby/src/app/routes.ts`)
  and `clock.mark()` each milestone.
- **Failure paths**: block a resource with `page.route("**/lobby-assets/**/*.js", lambda r: r.abort())`; hold a loading
  state by pointing a socket at a dead path from `context.add_init_script`.

## Filming a bot game

`record.py` films at 25 fps, too coarse to judge how a tile moves; use `record_bot_game.py` for motion on the board.

- **Check the first lines of `<name>-events.md` before judging anything**: the commit (a worktree may be behind `main`)
  and the frame rate, which falls when the machine is busy.
- **An event's second is when the server's message arrived**; the page plays it at its own pace after that, so a
  drawn tile shows well after its `draw` row. Look for the motion from the row onwards.
- **A silence between two rows is not a stall of the page**: a bot thinks for up to several seconds, and the server
  itself holds some discards for up to 2.1 s (`backend/game/internal/session/hold.go`).
- **Chromium renders in software here**: a repeated frame or a stop of up to about 0.1 s may be the machine, not the
  page. Order, positions, overlaps and durations are safe to judge; smoothness needs a real GPU.
- All four hands lie open and there is no sound: that is the watch page and the capture, not a bug.

## Profiling a hanchan

Run `record_profile.py lobby` first: it proves in seconds that recording works here. Open a trace in Chrome with DevTools →
Performance → Load profile; the `.json.gz` loads as it is, and each deal is a mark in the Timings track. The HAR loads in the Network panel.

- **The player is a script, not an agent**, so it keeps the turn timer: a guest page that clicks a random offered button, playable tile
  or OK after 0.5 to 2.5 s, by real mouse events. `--seed` fixes its choices, not the game, whose walls and bots differ each run.
- **Nobody busts out** (`tobi` off), so a random player's losses do not end the hanchan early.
- **Its own cost is in the trace**: `probeBoard`, `evaluate` and `UtilityScript` are the player looking at the page five times a second.
- **The frontends are built unminified** in the run directory, never in `dist/`, so a function has its source name; parsing costs
  more than in production, the rest is the same code.
- **Headless Chromium renders in software here**: script, style, layout, memory and node counts are safe to judge; raster, GPU and
  frame rate are not.
- **Read the summary by its trend.** Heap, nodes or listeners that climb through the whole game are a reason to look for a leak,
  not proof of one: a round can end with more on the board. Its seconds count from the trace's start, as DevTools' do.
- **The trace holds the main threads only**, no compositor or raster threads and no frames track: DevTools silently refuses a file
  over about 500 MB unpacked, which a whole game with them exceeds. Tasks under 10 µs and layer updates are left out for the same reason.
  The summary says when a very long game still exceeds it.
- **A long task with little time on the CPU waited for the machine**, not for the page: other work was running here. Judge the page by the
  CPU column of the long tasks.
- A trace Chrome dropped events from fails the run (`TRACE_BUFFER_KB`).

### Measuring a fix

Two hanchans never play alike, so compare a fix on `rerun`: take the HAR of one recorded hanchan, run it before the change and after, two
runs of each, at `--cpu-slowdown 1` and at `4`, which stands for a phone and shows the slow tasks a fast machine hides. Two runs of one build
differ by up to 10%. Nobody clicks in it and waits are cut to 0.6 s, so clicks, long idle times and the game's end need a hanchan.

### Finding problems in a trace

Start from the summary, then take the tool that fits; all three read the `.json.gz` as recorded, with no upload.

- **DevTools' Insights**, the Performance panel's left sidebar: ready findings on the loaded trace. *Forced reflow* names the functions
  that make the browser lay out in the middle of a script; *INP breakdown* takes apart the slowest click.
- **Perfetto's trace processor**: SQL over every event, best to ask what the slow tasks have in common. This lists what ran inside each
  task of 45 ms or more (its Python package downloads the processor on first use):

  ```bash
  uv run --no-project --with perfetto python - TRACE.json.gz <<'PY'
  import sys
  from perfetto.trace_processor import TraceProcessor

  QUERY = """
  with slow as (select * from slice where name = 'RunTask' and dur > 45e6)
  select round((slow.ts - (select min(ts) from slice)) / 1e9, 2) as at_s, round(slow.dur / 1e6) as task_ms,
    part.name, count(*) as times, round(sum(part.dur) / 1e6, 1) as ms
  from slow join slice part on part.track_id = slow.track_id and part.id != slow.id
    and part.ts >= slow.ts and part.ts + part.dur <= slow.ts + slow.dur
  where part.name in ('FunctionCall', 'Layout', 'UpdateLayoutTree', 'Paint', 'MinorGC', 'MajorGC', 'ParseHTML')
  group by slow.id, part.name having ms > 3 order by at_s, ms desc
  """
  for row in TraceProcessor(trace=sys.argv[1]).query(QUERY):
      print(row.at_s, row.task_ms, row.name, row.times, row.ms)
  PY
  ```

  Many `Layout` and `UpdateLayoutTree` in one task are a layout forced again and again.
- **`devtools-tracing`** on npm, a third-party build of DevTools' trace engine for Node: the same insights without a browser, for a
  script or an agent. Its `stats` command works on a game's trace; the insights need its library API.

- **`--restyle-causes`** when `UpdateLayoutTree` takes much of a trace or reaches many elements (`elementCount`): the trace then holds
  `StyleRecalcInvalidationTracking` and `StyleInvalidatorInvalidationTracking` events before each pass, which name the elements, the CSS
  selector or inline style, and the function behind it. One `:has()` rule or custom property can restyle the whole board. It slows the page, so
  take times from a run without it.

`chrome-devtools-mcp` records and explains a page of its own, but opens no saved trace.

## Before/after

1. `git worktree add <base-dir> <base-commit>`; copy this skill directory into `<base-dir>/.claude/skills/` (the base
   may not have it, or have an older one).
2. In the base worktree root: `make install-frontend` (and `mise trust` if asked), then
   `.claude/skills/flow-video/record.py record "<abs-dir>/base" <flags>`.
3. In the working tree root: the same command with the same flags into `"<abs-dir>/after"`.

Output directories are absolute and outside the worktree, so removing the worktree keeps them. Keep selectors valid on
both versions, note the base commit, and run one stack at a time, so neither slows the other.

## Reading the video

- **Video time ≠ script time.** The video starts when the page is created, before navigation; the first frame may be
  blank or already the first paint. Align video and script on a visible event (the login card appearing) before
  comparing, and align two videos the same way.
- **The scene detector misses small changes** (a badge, a nav link, a 7 px shift). Around a suspicious moment, dump every
  frame: `mkdir "$S/raw" && ffmpeg -ss 9.5 -to 13 -i run.mp4 "$S/raw/f%06d.png"` (25 fps, 40 ms apart; a bot
  game 60 fps). Raise sensitivity with a lower `THRESHOLD` (default `0.003`).
- **Measure, don't eyeball, a jump**: the scene PNGs are scaled to 960 px wide, so measure on full-resolution frames
  pulled from the mp4. Crop the region with pillow (`uv run --no-project --with pillow python -I …`) and compare the
  bounding box of a colour, or the edge brightness, across the swap.
- **Encoder artefacts**: a single frame of whole-screen softening, or dimming at the very end as the browser closes, is
  most likely the encoder, not a page state; confirm on the neighbouring frames before reporting it.
- **One run is one sample.** Repeat a run before calling a small timing difference real.
- **Sharing**: the frames directory with `index.txt`, plus the timeline, is the cheap way to hand a video to another
  agent. Before/after stills for the human: pull matching frames (`ffmpeg -ss <t> -i run.mp4 -frames:v 1 out.png`) and
  build collages with `.claude/skills/app-browser/collage.py`.
