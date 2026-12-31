# Game client v2 (TypeScript / lit-html)

Served on every game page. Client work does not bend the server to suit it; a protocol change is deliberate and lands
in both (`src/shared/protocol/AGENTS.md`).

Rules per part: `src/entities/client/` (dispatcher, what the seat owes, desync, live board), `src/entities/session/`,
`src/entities/table/`, `src/entities/replay/`, `src/shared/protocol/`, `src/views/`, `src/styles/` (board layout).
The board's look is `docs/game-client-look.md` ("the spec" in these files); its intro says what stands and what
gives way.

## Architecture

* **One dispatcher.** The live game, the replay and scenarios all run on `entities/client`'s pure
  `(state, event) → { state, effects }` transitions. They never run IO, read a clock or start a timer: they return
  `ClientEffect`s, and only the live driver (`views/game.ts`) executes them. Pending deadlines live in the state; the
  driver keeps one timer armed to `nextDeadline`, which comes back as a tick, and a tick before a deadline does
  nothing. Every event carries logical time; the state's `now` never runs back. The driver stamps a socket event
  when the arrival pacer releases it, not when it was received (`src/views/AGENTS.md`, The live game).
* **One immutable client state**, a discriminated union where a field's absence never stands in for a variant: a
  replay's state has no session, viewer or sync, so nothing live can be asked of it. Read what the seat owes through
  `decisionOf`, `roundConfirmOf`, `desyncOf`.
* **Timelines, not history.** Stepping back selects an earlier state from `buildClientTimeline`, never an inverse
  event, and a timeline executes no effect, so revisiting a prompt sends nothing.
* **One clock.** Every time the page reads is `browserClock`'s (`shared/clock`; `createSteadyClock` says how it takes
  a stepped wall and a sleep). Views take it as `deps.clock`; a test gives them `steadyClockOn` a `ManualClock`. Board motion's release timing
  runs on the animation timeline instead (`entities/table/AGENTS.md`).
* **Views are controller instances, one per mount.** `index.ts` and the lazy `replay-entry.ts` wire the browser's sources (socket factory,
  loader, clock, storage). A view keeps no module state, looks up no element by id, takes input only through its own
  root, and its dispose cancels every timer, socket, fetch and listener it owns; a callback after dispose is dropped.
  The live game is mounted through `mountOutsideCache` (`shared/lib`): a page the browser stores for the way back keeps
  its socket open, so the seat would look held by a player who left.
* **Components take faces, mappers take ids.** `Hand`, `Discards`, `Meld` take `TileFace`s; `GameBoard` renders a
  `BoardDisplayState` and decides nothing. A new board prop or panel is added to the mappers
  (`tableStateToDisplayState`, `tablePanel`, `playDisplay`, `replayDisplay`), never computed in a view or component.
  Every playable tile is a native button whatever its state.
* A new route also needs its path in the lobby's game page list (the `GET /play/…` routes of `backend/lobby/internal`, in `web/site.go` and `games/games.go`), which 404s others.
  The replay is a lazy route. Storybook routes, fixtures and styles and the zones overlay (`?zones=1`) are
  development-only and the production build rejects their modules, markup and styles, and any replay-only module reachable through an
  entry's static imports. `npm run build:dev` builds storybooks into `dist-dev/` for visual checks;
  `npm run build` keeps `dist/` production-only.
  Pico form rules and theme tokens, non-button links and the board debug overlay belong to the storybook stylesheet.
* `package.json` `sideEffects` lists every module with an import-time effect; a new one goes there or the build drops it.
* Language follows `docs/i18n.md`; read its *In code* before adding text or a code that is shown. Specific to this app:
  the shared settings rows, the yaku names (`yakuName` from `@ronin/shared/yaku-names`) and the rank names
  (`rankName` from `@ronin/shared/rank-names`) translate through
  `frontend/shared`'s own catalogs, never the game's. Debug output stays English.
* The language, the wind letters' script and the board's appearance are page state, never client state: a settings
  change goes through the view's `deps.setLanguage`, `deps.setWinds` or `deps.setBoardAppearance` and redraws, never
  through a command, a reducer or state. The Board tab's rows and stores live in `frontend/shared`, since the lobby's
  settings show them too.

## Structure

Layers depend downward only: `views/` → `entities/` → `shared/`. Slices import each other through their `index.ts`,
downward only: `replay` → `client` → `session`, `table` → `tile`. A `shared/` module's
`index.ts` is a border too: code outside it imports `@/shared/<module>`, never its files (tests excepted, as for
slices). `.oxlintrc.json` holds one `no-restricted-imports` override per layer and slice; a new slice needs its own,
and since an override replaces the rule's options, each repeats the zod and test bans. Generic
lit-html helpers (focus, Tab inside a modal) are `shared/ui`'s. A helper two layers need goes to
the lowest layer allowed to hold it. `src/fixtures/` is generated data; only storybook views and tests import it.

## Conventions

* Styles: Pico, dark scheme only
  (`styles/_pico.scss` assembles its modules; add styles there before using a new element).
  Every colour is a `--ronin-*` token from `styles/_theme.scss`, never a literal. Tile material is
  the generated bodies' (`npm run bodies`); `styles/_tile.scss` only places them and casts their shadows. One face, `--ronin-font`, but a named yakuman's seal and kanji in `--ronin-font-mincho`; aligning figures take `type.figures` on their own numeric
  element. The font stack matches the lobby's system sans-serif stack; no font files are downloaded.
* Zod is `zod/mini` only (lint bans classic: it does not tree-shake and its JIT breaks the CSP). `zod-setup.ts` turns
  the JIT off, so `index.ts` imports it before any module that builds a schema.
* `.stylelintrc.json` and the options of `.oxfmtrc.json` are copies of the lobby's; change both apps' together.
* `index.html` gives `body` the same flex column `styles/_theme.scss` gives it; keep the two in step. WebKit restarts
  a running animation when its box is rebuilt, which a change to `body`'s or `#app`'s `display` does, so a mismatch
  makes the page loader (`#page-loader`) restart its tiles when the client's styles land. The loader paints opaque
  from its first frame, moving only its tiles, since the room page hands off showing the same loader. Its ground is
  darker than the page's own: it sits between the lobby and a dimmed board, so a start never flashes. The board fades in
  over the same ground, which `.game` repeats in `styles/game-board/_pages.scss`.
* Supported floor: Safari 16.0, Chrome/Edge 108, Firefox 121 (`SUPPORTED_BROWSERS`, both apps' build `target`) and a
  667x375 landscape phone. That is a display: its
  browser boxes the board shorter while its bars show (how the pages let a swipe collapse the bars and which safe
  insets a phone board honours is `src/styles/AGENTS.md`). The geometry must lay out whole and tappable in the
  shown-bars boxes: an iPhone 11's Safari (896x275) and an Android Chrome's (891x331) are the visual check's
  `BROWSER_PHONES` (`scripts/visual-check/viewports.ts`), and the floor display's Safari box (667x236) is pinned by
  `tests/entities/table/lib/board-geometry-*.test.ts` alone. The rotate panel is a media query's choice alone; the session runs on under it.
  `supportsBoardCss` checks the CSS features the board cannot lay out without, and a browser lacking one gets a
  notice instead of any page (the lobby shows a banner). A new CSS feature the layout depends on joins that check,
  unless a fallback is cheap. The floor lacks `@property` (Firefox before 128, Safari before 16.4), `round()` (Chrome
  before 125) and `subgrid` (Chrome before 117), so a registration only saves work, and the other two stand in
  `@supports` over a plain value: a custom property holding `round()` drops whatever reads it, which hid the dora.
* `npm run sprite` rebuilds each tile set's committed sprite and its settings preview after a tile SVG
  changes; never hand-edit them. The faces are generated outside the repo; they are committed as the art. Each Ronin
  face keeps its art box as drawn: the faces are centred across by their outline when they are made, and centring them
  by ink weight would push calligraphic faces (西, 南, the man numerals) visibly off centre. FluffyStuff's faces are not
  centred when drawn, so its sprite does centre them by ink weight.
* The first set in `frontend/shared/src/tile-sets.ts` is the default. Changing it means rerunning `npm run kit` and
  `npm run motif` (the surround's wallpaper) and editing the sprite's path by hand in `index.html`'s preload and
  `scripts/tile-sprite-preload.ts`.
* `npm run bodies` rebuilds the tile bodies' sprite (`bodies.svg`) from `entities/tile/lib/tile-body.ts`, whose shares
  the geometry reads too. The injected bodies' sprite stays a rendered zero-size `<svg>`, never hidden: gradients, masks
  and clips inside `display: none` paint nothing through `<use>`. The faces' sprite is hidden, so a face's
  art can use none of them.
* The standing hand's art is shaded in its inks (`color-mix`), not by a filter or an opacity on the art: Chrome paints
  some faces blurred at 1x under either. The filter stays only for a browser without `color-mix`, where unshaded red
  fives would fall under 4.5:1.
* `npm run kit` rewrites the game server's tile image kit (`backend/game/internal/tileimage/kit.svg`). Rerun it after a
  change to the default set's sprite, the shared `tile-art.ts` or `tile-face.scss`, or the theme's tile colours:
  `tests/tile-kit.test.ts` fails while the committed kit differs.

## Tests

* Build protocol events with the factories in `tests/fixtures/`, never repeated literals. Session and dispatcher tests
  are sequences of client events with the effects each returns, never through the DOM; view tests inject fakes, never
  mock modules.
* `src/fixtures/seat-scenarios/`, `src/fixtures/replays/` and their `-sanma` counterparts are generated (`make generate-fixtures`), never edited
  by hand. A new interaction or replay case is a new scenario in `backend/game/cmd/fixtures`. Seat-scenario tests assert named checkpoints (decision, table, result), not effects alone. What
  the server cannot produce (client intents, ticks, switch sends, races) is a hand-written branch in
  `tests/fixtures/seat-transcripts.ts`.

## Visual check

A targeted check, not a gate: no `make` target, not in `make run-all-checks`. It shoots and checks only the pages and
viewports a run names (each viewport names its engine: WebKit for iPhones, Chromium otherwise), with no backend:
`npm run visual-check -- --page <name> --viewport <name> --shots <dir>` (repeatable, substring match). A phone change's worst case is a browser-boxed phone
(`phone-11-safari`, `phone-a25-chrome`), not a full display, which lacks the browser's bars that shorten the board.

* Playwright's `page.screenshot()` in WebKit on Linux paints in software and flattens 3D transforms, which iOS Safari
  does not, so the check's WebKit shots and contrast reads are compositor frames (`compositor.ts`). Never fix the
  board for a software shot's paint.
* A new page or check goes in its surface's module under `scripts/visual-check/surfaces/`, never the runner.
* The `browser-bars` pages are the only check that a phone's swipe can still collapse the browser's bars, on the
  live and replay routes themselves: run them after a change to either page's shell (`_pages.scss`, the views' root
  markup, the entries' page rest). The unit tests cover the notice alone.
* Overlap checks follow the spec's tiers: a tile or control over furniture is no failure. The plates' own clearance
  checks in `surfaces/board-badges.ts` are the exception.
* The check holds a few derived proportions at the reference viewports (`DERIVED` in `surfaces/board-layout.ts`),
  which has their only copy: change it in the same change as an approved composition that moves them.
* A board state worth checking at phone size is a story (`/play/storybook/decisions?state=<story>`), not a
  hand-written board.
