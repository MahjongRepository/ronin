# Shared frontend source (TypeScript)

Not a package: nothing is installed or built here. Its toolchain (lint, typecheck, format, tests) is
the lobby's, run from `frontend/lobby`.

* Import only a package both apps depend on at the same version: each app resolves these modules from its own
  `node_modules`.
* Run one file's tests with `cd frontend/lobby && npx vitest run --config vitest.shared.config.ts
  <path>`.
* The Docker builder stages copy only `src/` and `build-plugins/`, so a module in `src/` imports nothing outside it.
* `build-plugins/` holds the browser floor (`supported-browsers.mts`) and the Vite plugins both apps' builds run in
  Node. `media-not-queries.mts` names the media type in the `@media not (...)` the CSS minifier writes, which Safari
  before 16.4 drops, and fails the build on a query it cannot mend (an exclusive range joined by `and`: write
  `width <= 767.98px`); a script's `matchMedia` is not lowered, so it takes no range (`width > 768px`). They import only Node's own modules, and each
  app typechecks them through its `vite.config.ts`.
* Shared UI translates through `t` from `shared-i18n.ts` and its own catalogs (`src/locales/`), never
  an app's `t` or catalog (`docs/i18n.md`, In code). The app hands those catalogs over (`provideSharedTexts`) before it
  draws anything, so no module here may import them.
* The flat tile takes its colours from each app's own `--ronin-tile-*` tokens and draws only once its page has injected
  the chosen set's sprite (`tile-sprite.ts`). `tile-sprites/` and `tile-previews/` are generated (`npm run sprite` in the
  game client), never edited by hand. The game client's Node scripts import `tile-art.ts` and `tile-sets.ts` directly, so
  neither imports another module.
* `copying-array-methods.ts` gives Chrome 108 and 109 `toSorted` and its siblings (the floor is
  `frontend/game_v2/AGENTS.md`'s; a build target lowers syntax alone). Both apps' entries import it before anything
  else. Any other method newer than the floor needs the same.
* A text file a page cannot do without (its language, the tile sprite) is fetched through `stalled-download.ts`, which
  fails a download that stops moving, so the caller's retry gets its turn; a slow one that moves is never cut off.
* A failure the app catches but cannot recover from calls `reportBrowserError` (`browser-errors.ts`) beside its
  `console.error`, which reaches only the player's console; uncaught ones are reported by themselves. A report carries
  the error alone, never a message's content, a username or an address's query. A lobby page logs a failed request
  through `logFailedRequest` (`frontend/lobby/src/api.ts`), which reports an answer it could not read.
* The `ronin.v2.*` localStorage keys and the game handoff key (`session-storage.ts`; *Game client
  contract* in `docs/architecture.md`) are contracts between the apps and with data already in
  players' browsers: change one only together with every reader.

## Tests

Vitest in `tests/`, one file per module, importing `@ronin/shared/<module>`; no app fixtures.
