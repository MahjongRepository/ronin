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
* Loading never flashes: a view draws its static frame at once, a list still loading shows
  `list-loading.ts`'s placeholder, sized like its loaded rows or cards and fading in only after a short
  delay, and loaded rows and cards draw without an entrance animation. The games history keeps its old cards, dimmed, while new
  filters load; only a wait past a second swaps the count, or the older-games button's label, for *Loading…* in the
  same box, so nothing moves. An empty answer fades out under the placeholder, never staying as the new filters' result. The tournament page fades in the
  same way until its socket joins, so a fast load shows only the final page and never the fallback
  name or a lone *Connecting…*. The lobby's current games, empty
  more often than not, instead wait in their empty box with its lines hidden under a late muted loading line,
  grow only for real rows, and say they are unavailable, with Try again, once a first-games deadline passes
  without a games message. The deadline runs apart from the socket's opens, from the feed's start or an explicit
  retry until the first games message or stop; the feed keeps reconnecting meanwhile, and a late games message
  still replaces the unavailable box. The feed starts once the tables request succeeds. A failed request, or a feed that
  gave up reconnecting, shows the tables as unavailable, with the one Try again in place of both lists, which repeats
  the request or reconnects the feed. An unknown list never reads as empty.
* The first view of a page load and the chrome draw from the session the shell carries (`app/session.ts`,
  `readSessionSeed`); any later view asks the server, since the user may have changed it meanwhile, and the chrome
  follows every session the app loads and the answer to marking achievements as seen. Concurrent session requests
  share one. Until the answer, the player and achievements pages take the last known user (`lastKnownUser`) only to
  mark the viewer's own tab and name, and to load another player's achievements without waiting.
* **Data** goes through `api.ts`, which carries the CSRF rotation and the login redirect, and is
  validated before use. The log export copied in `games-history.ts` and the preload of the
  game's files (`session/game-preload.ts`) are the direct `fetch`es.
* **Settings** (`settings/`) open from the account menu in a dialog over the page, which stays mounted with its socket
  and seat, and as a page at `/settings`. They write the same localStorage keys the game client reads, only through the
  shared settings modules and rows, except the Character tab's pick and the Account tab's email, which are saved on the
  account through the API; a guest sees neither tab. The header, the tab bar and the Game and Board tabs are the game menu's own (`@ronin/shared/settings-frame`,
  `game-settings`, `board-settings`), styled by the shared `settings.scss`. The API token tab
  (`settings/api-token.ts`) is hidden for now, behind `showApiToken`; the token is shown once, from the POST's answer,
  and never fetched again.
* **Dialogs** (`lobby-dialog.ts`) live on `<body>`, outside `#lobby-spa`, so a view's unmount does not remove them.
  Each owner registers its own dismissal, and a route mount, an in-place address update and a game handoff dismiss
  them all.
* **Achievements off** (`@ronin/shared/achievement-setting`) is this browser's choice, made in the lobby's settings only: it hides
  the account menu's link and dot, the player card's medals and link, the achievements page (a note takes its place, and
  nothing is marked as seen) and the game's end column. The servers keep counting and other players still see them.
* The settings dialog owns the history entries it pushed, by an id in their state, and claims pops onto them through the
  router's pop hook, so Back closes it and Forward reopens it without a remount. A forced dismissal drops the id before
  closing and never calls `history.back()`, which could leave a room that has just mounted.
* While the mounted view says leaving gives up the seat (`leavingGivesUpSeat`, the room only), a plain click on a header
  or footer link asks first (`app/leave-question.ts`). The room's own Leave button and links do not ask. The question is
  dismissed like every lobby dialog: by a route mount, an in-place address update or a game handoff.
* **Hand analysis** (`hand-analysis/`, `/tools/analysis`) needs no login. The address is the hand shown: a new hand enters the
  history only once its analysis is shown, a refused one never does, and an address without a hand is replaced by a
  random one's. The last analysis stays on screen until the next answers. Its tiles are the shared flat tile in the tile
  set and labels the settings hold, followed while the page is open.
* **Learn is not released**: every build but a release has it, a local `npm run build` included. A release is a build
  with `APP_VERSION` set to anything but `dev`, the lobby server's own `DevMode` test, so pages and server agree. Here
  `LEARN_SHOWN` (`app/learn-shown.ts`) gates its links and `learnRoutes` checks `import.meta.env.VITE_RELEASE_BUILD`
  (`vite.config.ts`) itself, since the build drops the Learn chunk only for a check in the module that imports it. In the lobby server `DevMode` gates its pages, its API, the Learning achievements and what the
  rules and privacy pages say about it. Releasing it removes all of these.
* **Learn** (`learn/`, `/learn`) needs no login. An address of an unknown or upcoming lesson draws its course, of an
  unknown course the hub. The lesson's step in the address replaces the entry, so a reload keeps the step and Back leaves
  the lesson. A lesson is finished only by right answers to all its closing questions in one visit; reaching the recap
  is not enough. A finished lesson leads to the next open one, the last to a game.
  Lesson tiles always show their corner labels, whatever the settings say, since a beginner cannot read the faces yet.
  In Russian their letters are Cyrillic (В/Ю/З/С, Б/Зе/К), whichever wind letters the player picked for the board.
* **Learn progress**: without an account the finished lessons stay in this browser (`learnStore`). A registered player's
  page posts that list on every opening, posts a lesson at its finish, and forgets what the
  answer confirms, so the next registered account to open Learn here takes over what was finished without one. Only a
  registered player's page may call the endpoint, since `api.ts` turns a visitor's 401 into the login page. Until the
  answer the page claims nothing: the hub hides its count and the recap says neither finished nor unfinished. The
  course alone marks what this browser already knows as done, its own list and the last answer to the same player, so a
  lesson finished a moment ago never looks open.
* **Lesson tiles load early**: the course page already loads the tile art, so a lesson opened from it rarely starts on
  the tiles' short names.
* **Adding a lesson** is writing, not code: a folder in `learn/lessons/` with one markdown file per language, given to its
  entry in `courses.ts`, and its id in the server's `basicsLessons` (`backend/internal/achievements/catalogue.go`), which drops any
  other id, so without it a registered player's finish is never saved. The course's achievement asks for every lesson in that
  list and is derived on read, so a new lesson takes it back from those who had finished the course until they finish it too. The course and lesson names stay in the catalogs,
  since an upcoming lesson has no file yet. A lesson teaches riichi, not the client: no notes on taps, the timer, hints or
  where the table shows something.
* **Lesson files** (`learn/lesson-markdown.ts` reads them, `lessons/how-to-win/` is the example): a `##` heading per
  step, one paragraph, an optional `>` note, then what the step does. A list of `- [ ]` and `- [x]` answers is a
  question, whose tiles or words come before the colon and the explanation after it; each part lights up alone, so tiles
  that lie apart but belong together are one answer (`5m5p5s`). `` `tap …` `` is the row to tap when it differs from the
  answers in a row, `` `hand …` `` a hand shown below them; in both, `+` sets the tile the player drew apart, and in a hand
  `^` puts another player's discard on a line of its own above it, each with its label after the code, so what stands beside
  the hand is always the player's own draw. A hand with other tiles above it is labelled as the player's by itself, and the answer tiles, always above the player's hand, as the choices;
  another player's hand names its owner, `` `hand 345m…` The riichi player's hand ``, and lies on top, over the discards and the choices. A hand always stays on one line, its tiles shrinking to the screen, and every full hand of the course
  has the same tile size, which leaves room for two called groups, or for one and a drawn tile, so the hand never changes size between steps. In a question, spaces in a row without `+` mark the groups of the hand,
  which move apart once it is answered. After ` | ` come the called groups, the newest first as on the board, `'` behind the
  tile that was taken, which lies sideways and shows by its place whose discard it was: `` `hand 45p… ^ 6s | 7'77z` ``. Each counts as three
  tiles of the hand, a kan too, so a hand has 13 with them and a row to tap right after a call 14. An answer in words may
  name the call it makes, `- [x] Pon | 66'6z: …`: a tap then shows the hand after that call,
  the discard above it faded. Four tiles without a `'` (`Kan | 7777m`) are a closed kan with the drawn tile, its middle two
  shown face down.
  `` `discards 1z9m'4s` Your discards `` is a player's discards, one line for each player, six tiles in a row above the hand, their label always given and
  `'` behind the riichi tile; `` `tap discards …` `` makes them the row to tap, over an optional `hand`.
  Above all of these a question may show tiles under a label (`` `shown 4p` Dora indicator ``, one line each; `` `shown 9'99p 7'68p` `` draws called groups, `` `shown 9s1z / 4z` `` fades the tiles before the slash) and a small
  table: headings, `|---|` and one row, four columns at most. `` `scores 33,000 | east 25,000 | 25,000 | 17,000` `` lays the four
  players' scores out as they sit, in the order you, right, across, left, with the winds counted from the one marked `east`.
  `` `board` `` is a picture of the game board (`learn/board/`, one per language) without its wind letters; `` `board winds` ``
  draws them over it, only East until the question is answered. After a change to the board's look, shoot it again from
  `frontend/game_v2` with the local stack running: `LOBBY_PORT=<port> npm run lesson-board -- <Inter.ttf>`; the places in
  `_learn.scss` follow its crop. A question answered in
  words needs no hand. A plain list is rows of tiles to explore, `###` headings are hands to look at.
  The last three steps must be questions, since finishing and saving hang on them and the recap text every lesson shares
  says "all three questions". `# Recap` ends the file. The tiles, the answers and their order are repeated in every
  language, and a test holds the languages to each other. The parser keeps a number and its suit on one line, so write
  plain spaces.
* **Retained pages** (`retained/`): the scripts of the server-rendered pages. The lobby
  storybook is a development-only route; production ships none of it.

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

The room, the tournament and the lobby's feed each name the message types their socket sends in one union, and
`message-handlers.ts` requires a handler for each and logs a type it does not know. The unions are kept in step with
`backend/lobby` by hand: a new message goes into the page's union first.

The nav bar fits one row at every width in every language; a new nav item folds like the existing ones
(`app/chrome-ui.ts`, `styles/lobby/_nav.scss`). Russian is the longest and tightest just above each fold: 577px for a
visitor; 769px, 1024px (Tools) and 1280px (Learn) signed in.

The tournament page (`tournament/`) holds no seat. Its settings (name, chat, table) come with
the config, in `joined` and in `settings_changed`. Everyone always has the Results and My stats tabs, and the Settings tab until it finishes, then only the owner:
players read the table settings there, as in a room, and the owner's edits drafts, which hold only what differs
from the saved settings and survive a settings change made elsewhere; each form's save sends only its own
draft. Switching its tabs keeps the socket, so the user
stays online, and keeps the Tournament panel rendered at zero height, which keeps the chat's draft. The chat starts open
above 768px and folded below. Every join
hands it the current games (`joined`) and the chat (`history`). Its lists are the lobby's own: the home page's current games
(`current-games.ts`) and the games history's cards (`history/games-list-ui.ts`), whose data comes from the history API
filtered by the tournament. They are asked for again after every join and `game_ended`, as many as were shown, so a
reload or reconnect loses nothing. The results and the player's own stats are asked for when their tab opens and, while it is open, with the
history. A chosen column sorts first and the one chosen before it breaks the ties; a third press on it drops both; the place shown is always the
server's. The history grows without end, so it stays last on the page, below the chat.

The owner starts games in a dialog (`tournament/round-dialog.ts`, its state and rules in `round.ts`). The ladder it
numbers is the results in the server's order without the bots, then the players online without a result; it is loaded when the dialog
opens and after a game's end, but only grows once a number is typed, so a typed number never changes its player.
With bots chosen, a typed number of an offline player, a 0 and a number left out of a line become a bot's seat, sent as an
empty name, and the dialog shows the tables it will start. Closing the dialog drops the typed numbers. Everyone online is
picked at first, the owner too. The page sends names, never numbers.

A page that holds a lobby socket, and the lobby's feed, hold it through one `SocketSession` (`socket-session.ts`), which
owns the socket, the pending retry, the attempt count and the one binding to `page-lifetime.ts`, and reports its status
to the page:

* It releases the socket on `beforeunload`, since Firefox aborts a page's sockets as soon as a navigation
  starts, before `pagehide`, and the page would flash its lost connection state while it unloads.
  A navigation the user stops fires no `pagehide`, so the page rejoins a few seconds after they next return to it
  (focus or visibility). It waits because a page that really leaves can get the same events before its `pagehide`.
  Until the rejoin the resume below stays quiet, so one return never opens two sockets. A reconnect by hand ends the
  wait and cancels that rejoin.
* It releases it on `pagehide` and rejoins after a back-forward-cache restore, since Chromium keeps a
  cached page's socket open and answers the server's pings for it, so a user who navigates away would
  keep their seat.
* It reconnects with backoff, also before its first join, and also at once on resume (back after a long hide, or the
  network returns), since a socket can die without a close event while the page is in the background. Resume skips the
  backoff but leaves the room's join retry of a starting table alone, and does nothing once the page has ended.
* The delays start over only when the page says so: the room and the tournament on their join, not on the socket's open,
  the feed on each socket's first message.
* A dead link closes no socket and the browser hides the server's own pings, so the page asks for an answer itself
  (`heartbeat.ts`: a `ping` frame, answered `pong`) from the socket's first message on. Before that it gives a socket time to
  open (`CONNECT_TIMEOUT_MS`) and to bring the message (`FIRST_MESSAGE_TIMEOUT_MS`), longer, since the pong waits behind it.
  One given up closes with the replacing code, which holds the seat. A timer that fires late ran over a sleep or a throttled
  tab, so it asks again once instead of judging.
* It alone tells the player, for every page that holds one, through the one floating notice (`connection-notice.ts`): a late
  answer shows it until one comes in time, and the time without a connection shows it only past `LOST_NOTICE_MS`, so a
  deploy's quick reconnect does not, until the server's first message, since an open alone may lead nowhere. It moves into an
  open dialog, which covers the page and makes it inert. A late answer changes nothing else: the page stays usable. Once the
  retries are spent, the page's own alert takes over. The join retry of a starting table is no connection problem and shows
  none. A page still loading has no socket, so the same notice tells of any GET of `api.ts` left unanswered for
  `SLOW_REQUEST_MS`; a POST may take long on the server's side and shows none.
  The code of a page that loads on first use is watched the same way. Before the app's own code and texts are here, the
  shell's notice (`data-shell-notice`) shows by CSS alone, after as long.

A page leaves for the game with `location.replace` (the bot shortcut aside, see Bot shortcut), and the room's Leave table goes to the lobby with
an in-place navigation that replaces the history entry, so Back never restores a page whose rejoin
would only hand the user the same game or seat again. The one exception is a game that starts with settings open:
the dismissed dialog leaves the room's entry under the game, so the first Back loads the room, which hands the player
back to the game, or says the table is gone once it is over. For the same reason the room view never reloads for a
language change.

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

Every page hands off to a started game only through `session/` (`enterGame`, `enterGameKeepingPage`). Once a valid `game_starting` arrives, the room draws the game page's own loader
(`@ronin/shared/page-loader.css`) in its place and makes the chrome it covers inert. Should the page stay (the user
stopped the navigation), the loader offers to open the game again after a few seconds: the same credential-free URL with
the claim already stored, never a second claim or start. Start shows its pending state from the send until the game
starts, an error that may answer it arrives or the connection drops, and the seats stay locked meanwhile. The storage key and shape are the
handoff contract in `docs/architecture.md`; change them only together with the game client.

The pages a game starts from load the game page's files into the cache (`session/game-preload.ts`), once the lobby's
feed answered, the room is joined or a tournament's first past games settled, so they never compete with a page's first load; the other pages
load none. They load one at a time: all at once held the next room back by 12 seconds at 18 KB/s. Stopping
the load when the user creates a table was measured to open the room no sooner and to waste what had arrived.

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

While its create request runs, the lobby lists the tables as they were when it began, keeps the feed's latest list
for a failure to reveal, and disables every other way to open or join a table, the other mode's included. The create answer carries the config the
room's GET serves; the lobby hands it to the room view in memory (`room/created-room.ts`), so the room opens its socket
at once and draws the user's own seat as a preview. The preview is never room state: besides the seat, it only draws
the host's settings controls, disabled until the join, the server's `room_joined` replaces it whole, and a direct link,
reload or missing config loads through the GET.
A table opened from the list hands over only its mode (`room/joined-mode.ts`), so the loading frame has its seat count;
a direct link, a reload or a follow room, which a redirect opens, shows four seats until the config arrives.

The table settings' model, rows and summary (`table-settings.ts`, `table-settings-ui.ts`) are one for the room and the
tournament page, so a new setting is added there and shows on both. The
tournament page offers the presets too, but only the room saves one. The rules a four-player table can change are in
`table-rules.ts`, a list of switches beside the starting score, which the host may also type, and the uma. The
rows warn that bots are not built for another starting score or for play below 0; a mode whose descriptor has no `takesRules` shows neither them nor the
Tournament preset.

The host's one saved set of table settings lives in this browser (`savedTableStore`, `table-settings.ts`), since a
guest can host and has no account to keep it on. Only the create request applies it, so the new room's first paint
already shows it; a change of host or a follow room never does.

Every room opens on its Players view, for the creator too, and no socket message switches the view. Above 768px Players
holds the seats beside the chat; at 768px or less the chat is a view of its own, so `room/state.ts` derives the shown
view and the tab that carries the unread dot from the chosen tab and the width. A hidden view stays rendered at zero
height, which keeps the chat's draft, scroll position and auto-scroll without adding to the page's height.

## Bot shortcut

The home page has one section per mode of `GAME_MODES`, each with the same choices: the bot levels and a custom table.
Both modes state the same bot ranks, and the ? beside each heading says what they mean and who plays. Only a
choice's button acts, never its whole cell: solid for the bots, which start at once, secondary for the custom table.

The bot choices and the last table's "Play again" start the game with one request
(`POST /api/lobby/bot-games`) and open no room: the click puts the game page's loader over the lobby at once, so the
user sees lobby, loader, board.

* A refused start takes the loader down and says why on the lobby; the server decides every refusal. So does one
  unanswered past the page's deadline, longer than the server's; if its game exists, the feed offers Return.
* The lobby holds no seat, so it leaves with `enterGameKeepingPage` and Back returns to it. A back-forward-cache
  restore drops the loader.
* A level the game server runs (`server_bots`) counts as `Infinity` here and in the room: always enabled, with no count shown.
* A bot choice is disabled while its mode and level have fewer idle bots than the mode's other seats, a count the lobby
  feed's games message carries per mode, under the descriptor's `botCountsKey`.
* The last table is one slot in this browser (`lastTableStore`, `room/last-table.ts`). The host's page writes it when
  `game_starting` confirms its own start of a table whose other seats are all bots, in either mode, with the mode, the
  bots and the settings the room holds at that moment. A table a bot choice already starts, bots of one level with
  the standard settings, leaves the slot as it was, and so does a test game. A stored table without a mode is a four-player one. "Play again" sends it whole; the card says nothing of idle
  bots, and the server refuses the start while the mix lacks any. Its cross empties the slot, so the card follows the
  slot across tabs and returns: it never clears a table it does not show.

## Conventions

* The achievements page (`achievements/`) has a translator and a catalog of its own, in its lazy chunk, so no other page
  loads the achievements' texts. Inside the folder use only `@/achievements/i18n`, never `@/i18n`: `check-i18n` checks
  the folder against that catalog. The names are shared with the game client (`achievementName`,
  `frontend/shared/src/achievement-names/`). A Go test holds both catalogs to the achievements of
  `backend/internal/achievements`. The page belongs to a player (`/stats/players/<name>/achievements`), under the stats tabs;
  `/achievements` sends a registered player to their own and shows a guest the same layout, locked, with a warning in place of the summary and above each category. What the stats card
  also draws, the medals, lives outside the folder (`medals.ts`, `medals-ui.ts`) with the lobby's texts, and their coin in
  `frontend/shared` (`achievement-coin.ts`), since the game's end draws it too.
* The tournament pages, games history, stats and hand analysis load when first opened too (`app/lazy-page.ts`), because
  few first visits need them. What the chrome or another page needs of theirs (addresses, `stats/ui`'s section
  links) comes from a `state` or template module, never from the folder's `index.ts`, which would pull the page back
  into the entry.
* A page in a lazy chunk opened in a tab left open during a deploy asks for a file the new
  release no longer has. `lazyRoute` then compares the server's page with this tab's entry script and reloads only when
  they differ, no dialog is open and no navigation has begun (`frontend/shared/src/replaced-release.ts`), so a lost connection or a broken page never loops.
* The lobby page makes the same check when its feed reconnects and when it is opened from another page
  (`lobby/release-reload.ts`), and reloads for a newer release. It holds off while the page is busy (a dialog, an
  unanswered POST, a game or table being entered) and keeps trying on its own timer, since a quiet feed sends nothing.
  The room and tournament pages never reload on their own: they hold a seat or a chat draft.
* The Learn pages have a translator and a catalog of their own too, in their lazy chunk: inside `learn/` use only
  `@/learn/i18n`, never `@/i18n`.
* What differs between four players and sanma comes from the mode's descriptor in `game-modes.ts` (seat count, names,
  stored type, the value a room request sends); a view never asks which mode it is. Player
  count and game length are separate facts and never stand in for each other: a game shows its length (南 or 東,
  Hanchan) the same way in both modes, a listed table names it only when it is a tonpusen, and neither carries a mode badge, since its seats already show the count. Where no
  seats are in sight (the home sections, the last table, an invite's text) the count is written as in the switch.
* Every page that splits its content by mode draws the one segmented control of `mode-switch.ts`: stats show one mode
  at a time, the games history adds All first. A press adds a history entry, so Back undoes it, and the page's tabs
  keep the mode. The games history never combines the tournament filter with a mode without tournaments: the newer
  choice drops the older. A player's name links to their stats in the mode of the row or card it sits on.
* A player's stats page also narrows to one kind of opponents (`?opponents=`), which counts in its games, recent games chart and
  every total, and stays through a mode switch. The players list, the yakuman list and a tournament's My stats are never narrowed.
* The socket pages split like `room/`: `state.ts` (state and pure queries; the state object is plain data, with no socket
  or timer handle), `handlers.ts` (everything that reads or writes the socket, taking the state first and the
  `SocketSession` and the page's timers beside it), `ui.ts` (templates), `index.ts` (wiring). A page without a
  socket needs no `handlers.ts`.
* A `ui.ts` or `*-ui.ts` module is pure template construction plus one DOM edge per view: its `render<Page>`, which
  draws into the host and may set `document.title` and scroll the chat to its latest line. Any other DOM work around a
  render (moving focus, clearing a field) lives in the page's `index.ts` or a small adapter beside it (`room/focus.ts`).
* The lint holds the layers (`no-restricted-imports` in `.oxlintrc.json`): a `ui.ts` or `*-ui.ts` takes only types from
  `@/api`, `@/lobby-socket` and a `handlers` module; a `state.ts` takes only types from `@/i18n`, and nothing from
  `lit-html`, `@/lobby-socket`, a `handlers` or a view module. What turns a server's error code into text or a catalog
  key and reports an unknown one is the page's `errors.ts`.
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
* Named exports only in `src/` (tool configs such as `vite.config.ts` keep their default export).
* The console is for failures worth a report (`console.error`, `console.warn`), never debug logging.

## Tests

Vitest. New tests go in a `__tests__/` directory beside the code.
