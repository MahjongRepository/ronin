# Lobby app (TypeScript / lit-html)

The lobby's pages as one single-page app, started by `src/index.ts` on the server's shell and reduced
to the chrome on the server-rendered pages (terms, privacy, rules at `/man`, error pages). `app/routes.ts` is the route
list and the allowlist of links and URLs navigated in place; any other destination is a document
navigation.

* **Chrome** (`app/chrome.ts`, its templates in `app/chrome-ui.ts`): the one nav and footer of every page, whose
  logout form posts the meta CSRF token current at submit, since `api.ts` rotates it in place.
* **Views** export `mount<Page>View(host, ...)` returning
  `{unmount, rerender}`: `unmount` closes sockets, listeners and timers and drops any fetch that
  settles after it (no socket, render or redirect after dispose); `rerender` redraws from state for
  a language switch. Each view sets `document.title` in its render.
* A view never calls `router.navigate` synchronously inside its mount or unmount: the router's `resolve` is not
  re-entrant, so the outer mount would overwrite the new view.
* Loading never flashes and never moves the page: a view draws its static frame at once, a list still loading shows
  `list-loading.ts`'s placeholder, sized like its loaded rows or cards and fading in only after a short delay, and
  loaded rows and cards draw without an entrance animation. While new filters load, the games history keeps its old
  cards, dimmed, and a late *Loading…* takes the count's own box; an empty answer never stays as the new filters'
  result. The tournament page draws one frame from the first paint until its socket joins (`tournament/frame-ui.ts`, loaded
  with every page), its boxes in place, and at once with the name and layout the tournaments list showed (`tournaments/listed.ts`). The loaded page draws from
  the same templates, so lit keeps the elements and nothing fades in twice. *Connecting…* there means a lost connection only. The lobby's current games, empty more often than not, wait in their empty box and grow
  only for real rows.
* An unknown list never reads as empty: a failed request, a feed that gave up reconnecting or no games message by the
  first-games deadline shows the list as unavailable, with one Try again (`lobby/index.ts`, `lobby/lobby-feed.ts`).
  The socket's reconnects never restart that deadline, and a late games message still replaces the unavailable box.
* The first view of a page load and the chrome draw from the session the shell carries (`app/session.ts`,
  `readSessionSeed`); any later view asks the server, since the user may have changed it meanwhile. Until the answer,
  the player and achievements pages take the last known user (`lastKnownUser`) only to mark the viewer's own tab and
  name, and to load another player's achievements without waiting.
* **Data** goes through `api.ts`, which carries the CSRF rotation and the login redirect, and is
  validated before use. Only static files and the copied log export are fetched directly
  (`session/game-preload.ts`, `i18n/index.ts`, `games-history.ts`).
* **Settings** (`settings/`) open from the account menu in a dialog over the page, which stays mounted with its socket
  and seat, and as a page at `/settings`. They write the same localStorage keys the game client reads, only through the
  shared settings modules and rows, except the Character tab's pick and the Account tab's email, which are saved on the
  account through the API; a guest sees neither tab. The header, the tab bar and the Game and Board tabs are the game menu's own (`@ronin/shared/settings-frame`,
  `game-settings`, `board-settings`), styled by the shared `settings.scss`. No page passes
  `showApiToken`, so the API token tab (`settings/api-token.ts`) never shows; it is kept on purpose, not dead code. Its
  token is shown once and never fetched again.
* **Dialogs** (`lobby-dialog.ts`) live on `<body>`, outside `#lobby-spa`, so a view's unmount does not remove them.
  Each owner registers its own dismissal, and a route mount, an in-place address update and a game handoff dismiss
  them all.
* **Achievements off** (`@ronin/shared/achievement-setting`) is this browser's choice, made in the lobby's settings only: it hides
  the account menu's link and dot, the player card's medals and link, the achievements page (a note takes its place, and
  nothing is marked as seen) and the game's end column. The servers keep counting and other players still see them.
* The settings dialog has history entries of its own, claimed through the router's pop hook (`settings/dialog.ts`), so
  Back closes it and Forward reopens it without a remount. A forced dismissal gives the entries up first and never calls
  `history.back()`, which could leave a room that has just mounted.
* While the mounted view says leaving gives up the seat (`leavingGivesUpSeat`, the room only), a plain click on a header
  or footer link asks first (`app/leave-question.ts`). The room's own Leave button and links do not ask.
* **Hand analysis** (`hand-analysis/`, `/tools/analysis`) needs no login. The address is the hand shown: a new hand enters the
  history only once its analysis is shown, a refused one never does, and an address without a hand is replaced by a
  random one's. The last analysis stays on screen until the next answers.
* **Learn** (`learn/`, `/learn`) needs no login. An address of an unknown or upcoming lesson draws its course, of an
  unknown course the hub. The lesson's step in the address replaces the entry, so a reload keeps the step and Back leaves
  the lesson. A lesson is finished only by right answers to all its closing questions in one visit; reaching the recap
  is not enough. A finished lesson leads to the next open one, the last to a game.
  Lesson tiles always show their corner labels, whatever the settings say, since a beginner cannot read the faces yet.
* **Learn progress** (`learn/progress.ts`): without an account the finished lessons stay in this browser, and the next
  registered account to open Learn here takes them over. Only a registered player's page may call the endpoint, since
  `api.ts` turns a visitor's 401 into the login page. Until the answer the page claims nothing: the hub hides its count
  and the recap says neither finished nor unfinished. The course alone marks what this browser already knows as done, so
  a lesson finished a moment ago never looks open.
* **Lesson tiles load early**: the course page already loads the tile art, so a lesson opened from it rarely starts on
  the tiles' short names.
* **Adding a lesson** is writing, not code: a folder in `learn/lessons/` with one markdown file per language, given to its
  entry in `courses.ts`, and its id in the server's `basicsLessons` (`backend/internal/achievements/catalogue.go`), which drops any
  other id, so without it a registered player's finish is never saved. The course's achievement asks for every lesson in that
  list and is derived on read, so a new lesson takes it back from those who had finished the course until they finish it too. The course and lesson names stay in the catalogs,
  since an upcoming lesson has no file yet. A lesson teaches riichi, not the client: no notes on taps, the timer, hints or
  where the table shows something.
  A question about a call asks what the rules allow or names its goal (tenpai with a yaku, a yaku in sight), so one answer is
  right by fact: passing is a player's choice and never wrong by itself.
  The discard a lesson asks for is also the one a strong player would make from that hand.
* **Lesson files**: `learn/lesson-markdown.ts` and `learn/tile-notation.ts` read them and refuse, with its line number,
  what they cannot read. Every notation is in use in `learn/lessons/`, so start from the closest lesson: `how-to-win`
  for rows to explore or tap and plain hands, `calls` for called groups and calls as answers, `furiten` and `defense`
  for discards, `defense` for faded tiles, `scoring` for scores, tables and labelled tiles, `yaku` for the board and
  hands to look at. What the parser cannot say:
  * What stands beside the hand is always the player's own draw (`+`); another player's discard goes above it (`^`).
    Another player's hand names its owner in its label.
  * Each part of an answer lights up alone, so tiles that lie apart but belong together are one answer (`5m5p5s`).
  * Called groups go newest first, as on the board. `'` stands behind the taken tile, whose place shows whose discard it
    was; in a row of discards it stands behind the riichi tile.
  * A hand stays on one line and every full hand of the course has the same tile size, so it never changes size between
    steps.
  * The last three steps must be questions, since finishing and saving hang on them and the recap text every lesson
    shares says "all three questions".
  * The tiles, the answers and their order are repeated in every language, and a test holds the languages to each other.
    Write plain spaces between a number and its suit: the parser keeps them on one line.
  * `learn/board/` holds a picture of the game board per language. After a change to the board's look, shoot it again
    from `frontend/game_v2` with the local stack running: `LOBBY_PORT=<port> npm run lesson-board -- <Inter.ttf>`; the
    places in `_learn.scss` follow its crop.
* **Retained pages** (`retained/`): the scripts of the server-rendered pages. The tabs of the rules replace the page's
  content in place (`server-pages.ts`), because a document per tab draws the header anew and the page flickers; a link to
  a tab from any other page is still a document navigation. The lobby storybook is a development-only route; production ships none of it.

Text follows `docs/i18n.md` (In code) through `@/i18n`. The lobby's own consequence: the language
switch redraws the chrome and the page in place through each view's `rerender`, once the language's texts are loaded, and chat lines keep the
language they arrived in, except their times.

`lobby-socket.ts`'s close codes are a contract with the server; change them only together. The page
closes with one code when the user leaves and with another when it replaces its own socket to reconnect,
and it may rejoin after a transport loss or to resync its seats. The server decides from the code whether the seat is given up
or held (`backend/lobby/AGENTS.md`, Rooms, has the classification and the closes that are final for
the page), and a rejoin takes the held seat over (`docs/architecture.md`, Occupancy: one place per
user). A `replaced_by_new_connection` error is final
for the page: a newer connection of the same user took its place, so the page ends and does not
reconnect, or two tabs would take the place from each other forever. A page that lost its connection may not know that it
was replaced, so once joined it reconnects as `returning`, which never takes the place from a newer page; `connect()` is
the player's own act and does, while whatever the page does by itself goes through `rejoin()`.

The room, the tournament, the ranked wait and the lobby's feed each name the message types their socket sends in one union, and
`message-handlers.ts` requires a handler for each and logs a type it does not know. The unions are kept in step with
`backend/lobby` by hand: a new message goes into the page's union first.

The nav bar fits one row at every width in every language; a new nav item folds like the existing ones
(`app/chrome-ui.ts`, `styles/lobby/_nav.scss`). Russian is the longest and tightest just above each fold: 577px for a
visitor; 769px, 1024px (Tools) and 1280px (Learn) signed in.

The tournament page (`tournament/`) holds no seat. Everyone reads the table settings there, as in a room; once the
tournament finishes, the Settings tab is the owner's alone. The owner's edits are drafts that hold only what differs from
the saved settings, so they survive a settings change made elsewhere, and each form saves only its own draft. Switching
tabs keeps the socket, so the user stays online, and keeps the Tournament panel rendered at zero height, which keeps the
chat's draft. Its lists are the lobby's own (`current-games.ts`, `history/games-list-ui.ts`), the past games from the
history API filtered by the tournament. They are asked for again after every join and `game_ended`, as many as were
shown, so a reload or reconnect loses nothing. However the results are sorted, the place shown is the server's. The
history grows without end, so it stays last on the page, below the chat.

An unfinished tournament whose start time is ahead is upcoming (`tournaments/start.ts`, by this browser's clock): the list groups it
apart, and its page opens with the start time. The page shows the description, in the reader's language, else English, else
any written one, until the start time comes or the owner finishes the tournament, whichever is first (`hasStarted`,
`tournament/state.ts`). Both pages redraw regularly, so this ends once the time comes. Times are typed and shown in the browser's time zone.

The owner starts games in a dialog (`tournament/round-dialog.ts`, its state and rules in `round.ts`). The ladder it
numbers is the results in the server's order without the bots, then the players online without a result. Once a number
is typed the ladder only grows, so a typed number never changes its player, and the page sends names, never numbers.
Everyone online is picked at first, the owner too.

A page that holds a lobby socket, and the lobby's feed, hold it through one `SocketSession` (`socket-session.ts`), which
owns the socket, the pending retry, the attempt count and the one binding to `page-lifetime.ts`, and reports its status
to the page:

* It releases the socket on `beforeunload`, since Firefox aborts a page's sockets as soon as a navigation
  starts, before `pagehide`, and the page would flash its lost connection state while it unloads.
  A navigation the user stops fires no `pagehide`, so the page rejoins a few seconds after they next return to it
  (focus or visibility). It waits because a page that really leaves can get the same events before its `pagehide`.
  Until the rejoin the resume below stays quiet, so one return never opens two sockets.
* It releases it on `pagehide` and rejoins after a back-forward-cache restore, since Chromium keeps a
  cached page's socket open and answers the server's pings for it, so a user who navigates away would
  keep their seat.
* It reconnects with backoff, also before its first join, and also at once on resume (back after a long hide, or the
  network returns), since a socket can die without a close event while the page is in the background. Resume skips the
  backoff but leaves the room's join retry of a starting table alone, and does nothing once the page has ended. The
  ranked wait keeps a socket that is still open, since a new one would start a lone player's countdown over; its
  heartbeat finds a dead one.
* The delays start over only when the page says so: the room and the tournament on their join, not on the socket's open,
  the feed on each socket's first message.
* A dead link closes no socket and the browser hides the server's own pings, so the page asks for an answer itself
  (`heartbeat.ts`), from the socket's first message on, since the pong waits behind it; opening and the first message have
  longer limits of their own (`lobby-socket.ts`). A socket given up closes with the replacing code, which holds the seat.
* It alone tells the player, for every page that holds one, through the one floating notice (`connection-notice.ts`),
  which moves into an open dialog, since that makes the page inert. A quick reconnect, such as a deploy's, shows nothing
  (`LOST_NOTICE_MS`), and a shown notice stays until the server's first message, since an open alone may lead nowhere. A
  late answer changes nothing else: the page stays usable. Once the retries are spent, the page's own alert takes over.
  The join retry of a starting table is no connection problem and shows none. A page still loading has no socket, so the
  same notice tells of any GET of `api.ts`, or the code of a page that loads on first use, left unanswered for
  `SLOW_REQUEST_MS`; a POST may take long on the server's side and shows none. Before the app's own code and texts are
  here, the shell's notice (`data-shell-notice`) shows by CSS alone.

A page leaves for the game with `location.replace` (the bot shortcut aside, see Bot shortcut), and the room's Leave table goes to the lobby with
an in-place navigation that replaces the history entry, so Back never restores a page whose rejoin
would only hand the user the same game or seat again. The one exception is a game that starts with settings open:
the dismissed dialog leaves the room's entry under the game, so the first Back loads the room, which hands the player
back to the game, or says the table is gone once it is over.

## Build

The lobby backend maps `src/index.ts`'s script and stylesheet from the Vite manifest into its templates
(`backend/lobby/internal/web/assets.go`), so the build keeps that one entry. It maps the catalogs of the page's
language the same way, by their source paths, so moving a catalog changes both; the lobby logs a warning when the
manifest lacks one.
Development-only styles go through `styles/development.scss`; `scripts/check-build.ts` (run by `lint`)
rejects them and any light-theme CSS in the production build.
Pico's form styles are trimmed to the lobby's inputs and chat composer. Extend this local subset
when adding a control; do not reintroduce entire upstream form or layout modules for one element.
Use the system font stacks in `styles/_theme.scss`; the lobby makes no external font requests.

## Handoff

Every page hands off to a started game only through `session/` (`enterGame`, `enterGameKeepingPage`), and the room and the
tournament draw the game page's own loader (`@ronin/shared/page-loader.css`) in their place meanwhile. Should the page stay (the user
stopped the navigation), the loader offers to open the game again: the same credential-free URL with the claim already
stored, never a second claim or start. The ranked wait keeps its own page ("the game is starting") up instead and
brings the loader over it only when the game page is slow to come, so a fast start shows one loader, not two. The seats stay locked while a sent Start is unanswered. The storage key and shape
are the handoff contract in `docs/architecture.md`; change them only together with the game client.

The pages a game starts from load the game page's files into the cache (`session/game-preload.ts`), once the lobby's
feed answered, the room is joined or a tournament's first past games settled, so they never compete with a page's first load; the other pages
load none. They load one at a time, since all at once hold the next room back on a slow link. Do not
stop the load when the user creates a table: the room opens no sooner and what has arrived is wasted.

The lobby view never leaves for a running game on its own, so a second tab cannot take a seat over unasked. A user
who plays any game is offered the way back instead (`session/live-game.ts`), and the lobby hides every way to open or
join a table meanwhile. The tournament page leaves for one: the server sends a player of that tournament's live game
its `game_starting` on every join, and the page hands off at once, as for a start.

Sounds live in `lobby-sounds.ts`. While a game start sound delays the handoff, the page counts as handed off, so its
closed socket never reconnects. This handoff is the exception to "no redirect after dispose": once `game_starting`
arrived, the page enters the game even if the view was unmounted while the sound played, because the seat is the
player's.

A join refused as `already_in_game` can be answered with `game_starting` as its first and only message
(`docs/architecture.md`, Recovering a lost handoff), so each page handles `game_starting` the same way
whether or not it was ever seated.

## Creating a table

While its create request runs, the lobby lists the tables as they were when it began and disables every other way to open
or join one. The create answer carries the config the room's GET serves; the lobby hands it to the room view in memory
(`room/created-room.ts`), so the room opens its socket at once and draws the user's own seat as a preview. The preview is
never room state: the server's `room_joined` replaces it whole, and a direct link, reload or missing config loads through
the GET.

The table settings' model, rows and summary (`table-settings.ts`, `table-settings-ui.ts`) are one for the room and the
tournament page, so a new setting is added there and shows on both; only the room saves a preset. The rules a four-player
table can change are in `table-rules.ts`; a mode whose descriptor has no `takesRules` shows none of them.

The host's one saved set of table settings lives in this browser (`savedTableStore`, `table-settings.ts`), since a
guest can host and has no account to keep it on. Only the create request applies it, so the new room's first paint
already shows it; a change of host or a follow room never does.

Every room opens on its Players view, for the creator too, and no socket message switches the view. Above 768px Players
holds the seats beside the chat; at 768px or less the chat is a view of its own, so `room/state.ts` derives the shown
view and the tab that carries the unread dot from the chosen tab and the width. A hidden view stays rendered at zero
height, which keeps the chat's draft, scroll position and auto-scroll without adding to the page's height.

## Bot shortcut

The home page shows one mode of `GAME_MODES` at a time: the bot levels, Ranked and a custom table. Its switch keeps the
last pressed mode in this browser (`lobby/shown-mode.ts`), so the page comes back to it after a game; it writes no
address and no history entry, and an open page never follows another tab's press. The hidden mode's segment says how many
wait there for a ranked game, since nothing else on the page would. The last table, the open tables and the current games
always show both modes.

Only the switch carries icons (`lobby/home-icons-ui.ts`), one ronin per seat; a choice's button has none. The road above it
(`lobby/mode-road-ui.ts`) is the page's one ornament: a tree and a gate, with nothing more added. A bot button says its level and
the rank the bots play at, the ? beside the heading says who they are, and a line under the buttons that a press starts the game at once.

The bot choices and the last table's "Play again" start the game with one request
(`POST /api/lobby/bot-games`) and open no room: the click puts the game page's loader over the lobby at once, so the
user sees lobby, loader, board.

* A refused start takes the loader down and says why on the lobby; the server decides every refusal. So does one
  unanswered past the page's deadline, longer than the server's; if its game exists, the feed offers Return.
* The lobby holds no seat, so it leaves with `enterGameKeepingPage` and Back returns to it. A back-forward-cache
  restore drops the loader.
* The last table is one slot in this browser (`lastTableStore`, `room/last-table.ts`), written only when `game_starting`
  confirms the host's own start of a table whose other seats are all bots. A test game leaves it as it was, and so does a
  table a bot choice already starts (bots of one level with the standard settings). The card says nothing of idle bots:
  the server refuses the start while the mix lacks any. Its cross empties the slot, so the card follows the slot across
  tabs and returns: it never clears a table it does not show.

## Ranked

Beside the bots, and above them in one column, the home page has the shown mode's Ranked group (`lobby/ranked-ui.ts`): the player's rank and one
choice per game length, each a link to `/ranked/{game type}`, the only way into a ranked game. A guest sees the choices with
their buttons disabled and a note to register in place of the rank; at the address itself it reads the same and never
waits.

* A rank's points, what the next rank needs (null at 7 dan) and each place's points come from `GET /api/lobby/ranked`;
  no rule of the ranks is in TypeScript.
  The numbers load again when the player's game ends, on the feed's reconnect and, after a failed load, on Try again;
  a failed load keeps the ones shown. Until they are here, a hidden sample holds their room.
* The waiting page (`ranked/`) holds a place only while its socket is open, so a lost connection joins again by itself
  and leaving asks nothing. Any error but `match_starting` ends the wait for good; after a failed start the page
  offers to wait again, never by itself.
* It hands off with `location.replace` like the room, and never writes the last table, which stays unranked.

## Conventions

* The achievements page (`achievements/`) has a translator and a catalog of its own, in its lazy chunk, so no other page
  loads the achievements' texts. Inside the folder use only `@/achievements/i18n`, never `@/i18n`: `check-i18n` checks
  the folder against that catalog. The names are shared with the game client (`achievementName`,
  `frontend/shared/src/achievement-names/`). A Go test holds both catalogs to the achievements of
  `backend/internal/achievements`. What the stats card also draws, the medals, lives outside the folder (`medals.ts`,
  `medals-ui.ts`) with the lobby's texts, and their coin in `frontend/shared` (`achievement-coin.ts`), since the game's
  end draws it too.
* A tournament's page, games history, stats and hand analysis load when first opened too (`app/lazy-page.ts`), because
  few first visits need them; the tournaments list is too small to wait a round trip for. What the chrome or another page needs of theirs (addresses, `stats/ui`'s section
  links) comes from a `state` or template module, never from the folder's `index.ts`, which would pull the page back
  into the entry.
* A page in a lazy chunk opened in a tab left open during a deploy asks for a file the new
  release no longer has. `lazyRoute` then compares the server's page with this tab's entry script and reloads only when
  they differ, no dialog is open and no navigation has begun (`frontend/shared/src/replaced-release.ts`), so a lost connection or a broken page never loops.
* The lobby page makes the same check when its feed reconnects and when it is opened from another page
  (`lobby/release-reload.ts`), and reloads for a newer release once nothing on the page is busy.
  The room and tournament pages never reload on their own: they hold a seat or a chat draft.
* The Learn pages have a translator and a catalog of their own too, in their lazy chunk: inside `learn/` use only
  `@/learn/i18n`, never `@/i18n`.
* What differs between four players and sanma comes from the mode's descriptor in `game-modes.ts` (seat count, names,
  stored type, the value a room request sends); a view never asks which mode it is. Player
  count and game length are separate facts and never stand in for each other: a game shows its length (南 or 東,
  Hanchan) the same way in both modes, a listed table names it only when it is a tonpusen, and neither carries a mode badge, since its seats already show the count. Where no
  seats are in sight (the last table, an invite's text) the count is written as in the switch.
* Every page that splits its content by mode draws the one segmented control of `mode-switch.ts`: stats show one mode
  at a time, the games history adds All first. Next to it the players list, a player's page and the games history split by game length
  (`?length=`), All first: All merges both lengths in the browser, while the rank stays the seat count's in every length. A press adds a history entry, so Back undoes it, and the page's tabs
  keep the mode; the home page is the exception (Bot shortcut). The games history never combines the tournament filter with a mode without tournaments or with
  the ranked filter: the newer
  choice drops the older. A player's name links to their stats in the mode of the row or card it sits on, and a levelled
  bot's seat (`ai-hard-2`) to its level's page (`ai-hard`).
* A player's stats page also narrows to one kind of opponents (`?opponents=`), which counts in its games, recent games charts and
  every total except the ranked card's, and stays through a mode switch. The players list, the yakuman list and a tournament's My stats are never narrowed.
* The socket pages split like `room/`: `state.ts` (state and pure queries; the state object is plain data, with no socket
  or timer handle), `handlers.ts` (everything that reads or writes the socket, taking the state first and the
  `SocketSession` and the page's timers beside it), `ui.ts` (templates), `index.ts` (wiring). A page without a
  socket needs no `handlers.ts`.
* A `ui.ts` or `*-ui.ts` module is pure template construction plus one DOM edge per view: its `render<Page>`, which
  draws into the host and may set `document.title` and scroll the chat to its latest line. Any other DOM work around a
  render (moving focus, clearing a field) lives in the page's `index.ts` or a small adapter beside it (`room/focus.ts`).
* The lint holds these layers (`no-restricted-imports` in `.oxlintrc.json`). What turns a server's error code into text
  or a catalog key and reports an unknown one is the page's `errors.ts`.
* The server is authoritative: derive ready state, owner and start permission from its messages, don't keep a local copy.
  The host's bot change shows at once but stays unconfirmed (`unconfirmedBots`) until the server's echo: it locks its
  seat and Start, since the server starts with the bots it holds, which must be the ones the host sees.
  An error names no request, so one that arrives while a bot change is unconfirmed unlocks nothing: the page rejoins,
  and `room_joined` brings the server's seats.
* Styles: the locally maintained Pico subset (`src/assets/vendor/pico/`, assembled by `styles/_pico.scss`)
  styles semantic HTML; add classes only for
  project-specific components. Use the `--ronin-*` tokens from `styles/_theme.scss` rather than
  literal colors and fonts, and the phone and tablet widths from `styles/_breakpoints.scss`, which emits no CSS, so
  the separately compiled `development.scss` can use it too. `styles/lobby-app.scss` is the one entry stylesheet.
  Block text inherits `color`, so set it on the wrapper; focus comes from the one shared outline in
  `_theme.scss`, so components add no focus rings of their own.
* The console is for failures worth a report (`console.error`, `console.warn`), never debug logging.

## Tests

Vitest. New tests go in a `__tests__/` directory beside the code.
