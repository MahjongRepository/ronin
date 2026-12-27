# Shared frontend source (TypeScript)

Not a package: nothing is installed or built here. Its toolchain (lint, typecheck, format, tests) is
the lobby's, run from `frontend/lobby`.

* Import only a package both apps depend on at the same version: each app resolves these modules from its own
  `node_modules`.
* Run one file's tests with `cd frontend/lobby && npx vitest run --config vitest.shared.config.ts
  <path>`.
* The Docker builder stages copy only `src/` and `build-plugins/`, so a module in `src/` imports nothing outside it.
* `build-plugins/` holds the Vite plugins both apps' builds run in Node. They import only Node's own modules, and each
  app typechecks them through its `vite.config.ts`.
* Shared UI translates through `t` from `shared-i18n.ts` and its own catalogs (`src/locales/`), never
  an app's `t` or catalog (`docs/i18n.md`, In code). The app hands those catalogs over (`provideSharedTexts`) before it
  draws anything, so no module here may import them.
* The flat tile lives here for both apps: its markup (`flat-tile.ts`), its styles (`tile-face.scss`, coloured by each
  app's own `--ronin-tile-*` tokens), the faces' names and notation (`tile-faces.ts`) and the generated sprites
  (`tile-sprites/`, `npm run sprite` in the game client). A tile draws only once its page has injected the chosen set's
  sprite (`tile-sprite.ts`): the game client retries a failed load, the lobby leaves the short names in place.
  The game client's Node scripts import `tile-art.ts` and `tile-sets.ts` directly, so neither imports another module.
* The achievements' coin (`achievement-coin.ts`, its paint in `achievement-coin.scss`, coloured by each app's
  `--achievement-tier`) and names (`achievement-names/`, a catalog of its own) are drawn by the lobby's achievements page
  and the game client's game end.
* `copying-array-methods.ts` gives Chrome 108 and 109 `toSorted` and its siblings (the floor is
  `frontend/game_v2/AGENTS.md`'s; a build target lowers syntax alone). Both apps' entries import it before anything
  else. Any other method newer than the floor needs the same.
* The `ronin.v2.*` localStorage keys and the game handoff key (`session-storage.ts`; *Game client
  contract* in `docs/architecture.md`) are contracts between the apps and with data already in
  players' browsers: change one only together with every reader.

## Tests

Vitest in `tests/`, one file per module, importing `@ronin/shared/<module>`; no app fixtures.
