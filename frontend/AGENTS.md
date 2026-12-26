# Frontend

No app imports from another; a module both need lives in `shared/`, and each app bundles its own
copy of what it imports. At runtime they still meet only at the contract in `docs/architecture.md`
(*Game client contract*), so the game client can be replaced by any app that honours it. Pico copies
and styles stay per app, except the settings (`shared/src/settings.scss`: the header, tabs and rows with their colours
and sizes, the same in both apps), the flat tile (`shared/src/tile-face.scss`) and the page loader (`shared/src/page-loader.css`): the game page inlines it at build
(`game_v2/scripts/page-loader-style.ts`) and the lobby's room draws the same loader over the page while it hands a
starting game off, so the two pages meet without a blank or a different frame.

Both apps draw corners with the same two radii, each from its own `_theme.scss`: `--ronin-corner-label`
for a small label, badge, chip or key hint, `--ronin-corner-panel` for a panel, card, menu or control.
Only round or pill shapes (dots, seats, the riichi stick, a toggle), hairlines, the tiles and the
result's seal draw their own; nothing else picks a radius.

## Tooling

Node is pinned to one exact version in two places, kept in step: the repo's `mise.toml` for
development (`mise trust && mise install` once) and
`NODE_VERSION` in `deploy/Dockerfile` for the image.

Add or upgrade a package with `npm install <pkg>@latest`, which takes the newest version past each
app's `.npmrc` cooldown.
A package's install script runs only once `allowScripts` in `package.json` approves it
(`npm install-scripts ls`); `@parcel/watcher`'s stays denied because its prebuilt binaries make the
node-gyp fallback build unnecessary.

Each app's `.oxfmtrc.json` keeps `embeddedLanguageFormatting` off: with it on, oxfmt reflows the
HTML inside lit-html `html` templates, splitting tags as `</a\n>` to keep their whitespace exact.
Format only with `make format-frontend`, never with `oxfmt` called directly: a run without an app's config falls
back to oxfmt's defaults (2-space indent, reflowed templates) and rewrites dozens of unrelated files, and a later
correct run does not undo the reflow, so those files have to be restored from git.

Every tsconfig extends `tsconfig.base.json`, which the image's two builder stages copy beside the app. `oxlint.base.json`
bans import cycles, `any` and `!` in application code only: tests and scripts keep simpler rules.

`lint` runs oxlint a second time with `oxlint.promises.json`, the type-aware rules against dropped promises, over
application code only. It stays a separate run because type awareness in the main config would switch on every other
type-aware rule of its categories. `shared/` has no `node_modules`: its run finds `tsgolint` only through the `PATH` that
`npm run` in the lobby sets, so run the script there, not oxlint by hand.

Every deprecation the installed Sass marks active is fatal in each app's stylesheets, vendored Pico
included (`fatalDeprecations` in `vite.config.ts`; `lint` runs the same build in memory through
`scripts/check-build.ts`). A Sass upgrade can therefore fail lint, the build and the dev server on a
newly deprecated construct; migrate the construct rather than silencing the deprecation.

Each app's Pico subset lives in `src/assets/vendor/pico/` and is maintained locally: edit it directly,
never sync it from upstream, and read its README before changing it. All local Sass `@use` and
`@forward` paths and asset URLs use `@/`, inside Pico too; Sass built-ins keep their `sass:` URLs.
Keep each copy's MIT `LICENSE.md` and its full notice in `legal/THIRD_PARTY_NOTICES.txt` in sync:
`legal/` is Vite's public directory, so that file is the notice the built app ships.

Tests: `describe` names the subject, `it` what it pins; no comments in test files.

## UI changes

Vitest does not show what a page looks like, so a change to the UI is checked in the browser
(`.claude/skills/app-browser/SKILL.md` has the recipes, and says where shots are saved and how they
are presented):

* Shoot only the changed area plus its single worst case (the smallest phone, the densest state that
  holds the changed element), before (base commit) and after (working tree) on the same data and
  state: desktop through `agent-browser`, an iPhone in WebKit, the v2 client through its targeted
  visual check (`frontend/game_v2/AGENTS.md`, Visual check).
* Take the before shots ahead of the first UI edit. Once the change exists, serve the base from a
  scratchpad `git worktree`, after `make install-frontend` there: it gets its own ports (the root
  `AGENTS.md`, Worktrees), except on a base without `bin/worktree-settings.sh`, where `GAME_PORT`,
  `LOBBY_PORT`, `VITE_PORT` and `GAME_V2_VITE_PORT` are set by hand. Its
  `var/storage.db` starts empty, so register `dev` there too, in a separate
  `agent-browser --session` (the skill's *Logging in*). Stop it and `git worktree remove` it
  afterwards.
* Compare each after shot with its before as a player would see it: alignment, spacing, hierarchy
  (one primary action), wrapping, clipping, anything lost or duplicated. A clean capture is not a
  good layout, so fix what reads poorly. A difference the diff does not explain is a bug until shown
  otherwise: investigate it and report it, never as a capture artefact.
