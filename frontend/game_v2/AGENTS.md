# Game client v2 (TypeScript / lit-html)

Served on every game page. Adapt the client to the server, never the server to it.

Rules per part: `src/entities/client/` (dispatcher, what the seat owes, desync, live board), `src/entities/session/`,
`src/entities/table/`, `src/entities/replay/`, `src/shared/protocol/`, `src/views/`, `src/styles/` (board layout).
The board's look is `docs/game-client-look.md`; where it and any `AGENTS.md` or the gate disagree, the spec wins.

## Architecture

* **One dispatcher.** The live game, the replay and scenarios all run on `entities/client`'s pure
  `(state, event) → { state, effects }` transitions. They never run IO, read a clock or start a timer: they return
  `ClientEffect`s, and only the live driver (`views/game.ts`) executes them. Pending deadlines live in the state; the
  driver keeps one timer armed to `nextDeadline`, which comes back as a tick, and a tick before a deadline does
  nothing. Every event carries logical time; the state's `now` never runs back.
* **One immutable client state**, a discriminated union where a field's absence never stands in for a variant: a
  replay's state has no session, viewer or sync, so nothing live can be asked of it. Read what the seat owes through
  `decisionOf`, `roundConfirmOf`, `desyncOf`.
* **Timelines, not history.** Stepping back selects an earlier state from `buildClientTimeline`, never an inverse
  event, and a timeline executes no effect, so revisiting a prompt sends nothing.
* **One clock.** Every time the page reads is `browserClock`'s (`shared/clock`; `createSteadyClock` says how it takes
  a stepped wall and a sleep). Views take it as `deps.clock`; a test gives them `steadyClockOn` a `ManualClock`.
* **Views are controller instances, one per mount.** `index.ts` and the lazy `replay-entry.ts` wire the browser's sources (socket factory,
  loader, clock, storage). A view keeps no module state, looks up no element by id, takes input only through its own
  root, and its dispose cancels every timer, socket, fetch and listener it owns; a callback after dispose is dropped.
* **Components take faces, mappers take ids.** `Hand`, `Discards`, `Meld` take `TileFace`s; `GameBoard` renders a
  `BoardDisplayState` and decides nothing. A new board prop or panel is added to the mappers
  (`tableStateToDisplayState`, `tablePanel`, `playDisplay`, `replayDisplay`), never computed in a view or component.
  Every playable tile is a native button whatever its state.
* A new route also needs its path in the lobby's game page list (`backend/lobby/app/server/app.py`), which 404s others.
  The replay is a lazy route. Storybook routes, fixtures and styles are development-only and the
  production build rejects their modules, markup and styles, and any replay-only module reachable through an
  entry's static imports. `npm run build:dev` builds storybooks into `dist-dev/` for visual checks;
  `npm run build` keeps `dist/` production-only.
  Pico form rules and theme tokens, non-button links and the board debug overlay belong to the storybook stylesheet.
* `package.json` `sideEffects` lists every module with an import-time effect; a new one goes there or the build drops it.
* Every user-visible string goes through `t()` from `@/shared/i18n` (`docs/i18n.md`), with catalogs in
  `src/shared/i18n/locales`; the shared settings rows translate through `frontend/shared`'s own catalogs
  (`frontend/shared/src/locales`), never the game's, and so do the yaku names (`yakuName` from
  `@ronin/shared/yaku-names`, keys in the shared catalogs). Maps hold `MessageKey`s, and a closed set is a literal
  key table; no `t()` runs at module scope, and state keeps codes, translated only when shown. Debug output and
  storybook prose stay English. A server-owned id family builds its key and gets one test walking every id in all
  three locales; the yaku one is `frontend/shared/tests/yaku-names.test.ts`. Game logic uses protocol codes and ids,
  never displayed text.
* The language lives only in the `lang` cookie, with no storage key. A switch from the settings menu applies through
  the view's `deps.setLanguage` (cookie, `<html lang>`, title) and redraws; it never goes through a command, a
  reducer or state. The wind letters' script (`deps.setWinds`) and the board appearance (`deps.setBoardAppearance`: tile
  indices, dora placement) are page attributes set the same way, never client state; `frontend/shared/src/winds.ts`
  and `board-appearance.ts` say how each persists. The Board tab's game-only choices (table and back colours, pattern,
  image, tile set) go through the same `setBoardAppearance`; each `shared/lib` module keeps its own `ronin.v2.*`
  key and shows the choice as a root attribute or `--ronin-*` property.

## Structure

Imports use `@/` for `src/`. Layers depend downward only: `views/` → `entities/` → `shared/`. Slices import each
other through their `index.ts`, downward only: `replay` → `client` → `session`, `table` → `tile`, and `analysis` → `tile`. `.oxlintrc.json`
enforces this with one `no-restricted-imports` override per layer and slice; a new slice needs its own override, and
since an override replaces the rule's options, each repeats the zod and test bans. A `shared/` module's `index.ts` is
a border too: code outside it imports `@/shared/<module>`, never its files (tests excepted, as for slices). Generic
lit-html helpers (focus, Tab inside a modal) are `shared/ui`'s. A helper two layers need goes to
the lowest layer allowed to hold it. `src/fixtures/` is generated data; only storybook views and tests import it.

## Conventions

* lit-html components are functions returning a `TemplateResult`; named exports only; no `console.log`.
* Styles: the locally maintained Pico subset in `src/assets/vendor/pico/`, dark scheme only
  (`styles/_pico.scss` assembles its modules; add styles there before using a new element).
  Every colour is a `--ronin-*` token from `styles/_theme.scss`, never a literal. Tile material is
  the generated bodies' (`npm run bodies`); `styles/_tile.scss` only places them and casts their shadows. One face, `--ronin-font`, but a named yakuman's seal and kanji in `--ronin-font-mincho`; aligning figures take `type.figures` on their own numeric
  element. The font stack matches the lobby's system sans-serif stack; no font files are downloaded.
* Zod is `zod/mini` only (lint bans classic: it does not tree-shake and its JIT breaks the CSP). `zod-setup.ts` stays
  the first import of `index.ts`.
* Lint and format follow the lobby's config; keep them in sync. `new-cap` exceptions list this app's components.
* Supported floor: Safari 16.4, Chrome/Edge 108, Firefox 128 and a 667x375 landscape phone. That is a display: its
  browser boxes the board shorter (iOS 26 Safari keeps 139px of bars in landscape, 667x236 on that phone, 896x275 on
  an iPhone 11; Android Chrome about 80px). The live page and the replay stand a large viewport tall so a swipe collapses the
  bars, which the live board's notice asks for, and the geometry must still lay out whole and tappable in the shown-bars box
  (`tests/entities/table/lib/board-geometry.test.ts`, the visual check's `BROWSER_PHONES`). A phone board honours
  the side and top safe insets only and is classified from the page's raw box, whatever its current padding. The rotate panel is a
  media query's choice alone; the session runs on under it. The board cannot lay out without `:has()`, container
  queries, `dvh` and `@property`: `supportsBoardCss` checks them, and a browser lacking one gets a notice instead of
  any page (the lobby shows a banner). A new CSS feature the layout depends on joins that check.
* `npm run sprite` rebuilds each tile set's committed sprite and its settings preview (5m 5p 5s 1z) after a tile SVG
  changes; never hand-edit them. Each Ronin face keeps its art box as drawn: the faces are centred across by their
  outline when they are made, and centring them by ink weight pushed calligraphic faces (西, 南, the man numerals)
  visibly off centre. FluffyStuff's faces are not centred when drawn, so its sprite centres each by ink weight and draws its man, pin and honor faces 1.08 larger to match Ronin's fill. Its symbols
  draw past their 300 x 400 art box, so a wide glyph is cut only by the tile's outline; it orders the faces suit by
  suit, which keeps similar paths together and compresses better. `FACE_ART_SUIT_SCALE`
  sets only a suit's scale and vertical ink centre. `shared/lib/tile-sets.ts` names the tile sets; the first is the
  default, which the game server's tile images, the surround's wallpaper (`npm run motif`) and `index.html`'s preload use. The board draws the set the player picks in
  the Board tab: `entities/tile`'s sprite loader fetches its sprite, and a set picked later stops the load before it, so a superseded load injects nothing. Its status stays ready while any set's faces are shown, and a picked set whose tries are spent hands the choice back to the shown set; the Tiles row's pressed state follows the choice itself (`shared/ui/tile-set-pressed.ts`), with no redraw. The faces are generated outside the repo; they are committed as the art. `npm run bodies` rebuilds the tile bodies' sprite (`bodies.svg`)
  from `entities/tile/lib/tile-body.ts`, whose shares the geometry reads too. `index.ts` bundles it raw and injects it
  before the first render as a rendered zero-size `<svg>`: gradients, masks and clips inside `display: none` paint
  nothing through `<use>`.
* `npm run kit` rewrites the game server's tile image kit (`backend/game_v2/internal/tileimage/kit.svg`) from the
  tile set's sprite, `flatCardBox` and the theme's colours (each face still draws past its art box there, cut only
  by its card). It refuses a sprite that lacks a face, a painted face that draws nothing, and art whose painted bounds
  cross the straight inner edge of a card's rim (`scripts/tile-kit-clearance.ts`); rerun it after
  any of them changes, since
  `tests/tile-kit.test.ts` fails while the committed kit differs.

## Tests

* Vitest. Tests live in `tests/` mirroring `src/` paths and import through `@/`; helpers in `tests/fixtures/` through
  `#tests/`. `describe` names the subject, `it` says what it pins; no doc or file-header comments.
* Build protocol events with the factories in `tests/fixtures/`, never repeated literals. Session and dispatcher tests
  are sequences of client events with the effects each returns, never through the DOM; view tests inject fakes, never
  mock modules.
* `src/fixtures/seat-scenarios/` and `src/fixtures/replays/` are generated (`make generate-fixtures`), never edited
  by hand. A new interaction or replay case is a new scenario in `backend/game_v2/cmd/fixtures`. Seat-scenario tests assert named checkpoints (decision, table, result), not effects alone. What
  the server cannot produce (client intents, ticks, switch sends, races) is a hand-written branch in
  `tests/fixtures/seat-transcripts.ts`.

## Visual check

A targeted check, not a gate: no `make` target, not in `make run-all-checks`. It shoots and checks only the pages and
viewports a run names (each viewport names its engine: WebKit for iPhones, Chromium otherwise), with no backend:
`npm run visual-check -- --page <name> --viewport <name> --shots <dir>` (repeatable, substring match). A phone change's worst case is a browser-boxed phone
(`phone-11-safari`, `phone-a25-chrome`), not a full display, which lacks the browser's bars that shorten the board.

* Playwright's `page.screenshot()` in WebKit on Linux paints in software and flattens 3D transforms (Playwright #21620,
  WebKit bug 68276); WebKit's compositor and iOS Safari draw them right. The check's WebKit shots and contrast reads are compositor frames (`compositor.ts`, JPEG); checks of DOM
  boxes hold in every engine. Never fix the board for a software shot's paint.
* A new page or check goes in its surface's module under `scripts/visual-check/surfaces/`, never the runner.
* The `browser-bars` pages are the only check that a phone's swipe can still collapse the browser's bars, on the
  live and replay routes themselves: run them after a change to either page's shell (`_pages.scss`, the views' root
  markup, the entries' page rest). The unit tests cover the notice alone.
* Overlap checks follow the spec's tiers (`isFurnitureOverlap`, `checkPlatesClear`); no check keeps furniture in view.
* The check holds a few of the spec's proportions (`DERIVED` in `surfaces/board.ts`); change the spec's table and
  the check together.
* A board state worth checking at phone size is a story (`/play/storybook/decisions?state=<story>`), not a
  hand-written board. A passing check says nothing about clarity or hierarchy.
