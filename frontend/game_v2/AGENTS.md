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
* Language follows `docs/i18n.md`. Specific to this app: the shared settings rows and the yaku names (`yakuName` from
  `@ronin/shared/yaku-names`) translate through `frontend/shared`'s own catalogs, never the game's. State keeps
  codes and no `t()` runs at module scope (`docs/i18n.md`, In code), so a language switch needs only a redraw. A
  server-owned id family builds its key and gets one test walking every id in all three locales; the yaku one is
  `frontend/shared/tests/yaku-names.test.ts`. Game logic uses protocol codes and ids, never displayed text. Debug
  output and storybook prose stay English.
* The language lives only in the `lang` cookie, with no storage key. A switch from the settings menu applies through
  the view's `deps.setLanguage` (cookie, `<html lang>`, title) and redraws; it never goes through a command, a
  reducer or state. The wind letters' script (`deps.setWinds`) and the board appearance (`deps.setBoardAppearance`: tile
  indices, dora placement) are page attributes set the same way, never client state; `frontend/shared/src/winds.ts`
  and `board-appearance.ts` say how each persists.
  The Board tab's other choices go through the same `setBoardAppearance`; its rows and stores live in `frontend/shared`,
  since the lobby's settings show them too.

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
* Lint and format follow the lobby's config; keep them in sync.
* `index.html` gives `body` the same flex column `styles/_theme.scss` gives it; keep the two in step. WebKit restarts
  a running animation when its box is rebuilt, which a change to `body`'s or `#app`'s `display` does, so a mismatch
  makes the page loader (`#page-loader`) restart its tiles when the client's styles land. The loader paints opaque
  from its first frame, moving only its tiles, since the room page hands off showing the same loader.
* Supported floor: Safari 16.4, Chrome/Edge 108, Firefox 128 (the build's `target` in `vite.config.ts`) and a
  667x375 landscape phone. That is a display: its
  browser boxes the board shorter while its bars show (how the pages let a swipe collapse the bars and which safe
  insets a phone board honours is `src/styles/AGENTS.md`). The geometry must lay out whole and tappable in the
  shown-bars boxes: an iPhone 11's Safari (896x275) and an Android Chrome's (891x331) are the visual check's
  `BROWSER_PHONES` (`scripts/visual-check/viewports.ts`), and the floor display's Safari box (667x236) is pinned by
  `tests/entities/table/lib/board-geometry-*.test.ts` alone. The rotate panel is a media query's choice alone; the session runs on under it.
  `supportsBoardCss` checks the CSS features the board cannot lay out without, and a browser lacking one gets a
  notice instead of any page (the lobby shows a banner). A new CSS feature the layout depends on joins that check.
* `npm run sprite` rebuilds each tile set's committed sprite and its settings preview after a tile SVG
  changes; never hand-edit them. Each Ronin face keeps its art box as drawn: the faces are centred across by their
  outline when they are made, and centring them by ink weight would push calligraphic faces (西, 南, the man numerals)
  visibly off centre. FluffyStuff's sprite centres and scales its faces by ink weight (`scripts/build-tile-sprite.ts`). Its symbols
  draw past their 300 x 400 art box, so a wide glyph is cut only by the tile's outline. The first set in
  `frontend/shared/src/tile-sets.ts` is the default, which the game server's tile images, the surround's wallpaper
  (`npm run motif`) and `index.html`'s preload use. The faces are generated outside the repo; they are committed as the art. `npm run bodies` rebuilds the tile bodies' sprite (`bodies.svg`)
  from `entities/tile/lib/tile-body.ts`, whose shares the geometry reads too. The injected sprite stays a rendered zero-size
  `<svg>`, never hidden: gradients, masks and clips inside `display: none` paint
  nothing through `<use>`. The standing hand's art is shaded in its inks (`color-mix`, mixed in as the tile sprite is injected), not by a filter or
  an opacity on the art: Chrome paints some faces blurred at 1x under either. The filter stays only for a browser without
  `color-mix`, where unshaded red fives would fall under 4.5:1.
* `npm run kit` rewrites the game server's tile image kit (`backend/game/internal/tileimage/kit.svg`) from the
  tile set's sprite, `flatCardBox` (`frontend/shared/src/tile-art.ts`) and the theme's colours (each face still draws past its art box there, cut only
  by its card). Rerun it after
  any of them changes, since
  `tests/tile-kit.test.ts` fails while the committed kit differs.

## Tests

* `tests/tsconfig.json` covers the tests and `tsconfig.json` only `src/`, so application code can take stricter compiler
  flags than the tests; editors pick the nearest one.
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
* Overlap checks follow the spec's tiers: a tile or control over furniture is no failure. The one check on a plate,
  `checkPlatesClear` (`surfaces/board-badges.ts`), fails a plate's pill drawn within `PLATE_TILE_GAP` px of a tile,
  a side river's fourth row excepted: it may run over a plate, as on `window-tall`. So are a seat's own set-aside
  Norths, which stand flush to their owner's plate by design.
* The check holds a few derived proportions at the reference viewports (`DERIVED` in `surfaces/board-layout.ts`),
  which has their only copy: change it in the same change as an approved composition that moves them.
* A board state worth checking at phone size is a story (`/play/storybook/decisions?state=<story>`), not a
  hand-written board. A passing check says nothing about clarity or hierarchy.
