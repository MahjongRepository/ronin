# Views

The route views: the live game's driver, the replay page and the storybook.

## The live game (`game.ts`)

- Until the table holds a game (the first deal or a snapshot) and while nothing ended the session, the page draws
  the client slice's `WaitingScreen` in the board's place, never an empty board: the deal brings the board in
  whole, its opening screen with it. `index.html` holds the page loader: three tile backs and the line the lobby
  stamps into `data-loading`, in the reader's language, on `#page-loader`'s pseudo-elements, a sibling of `#app` the
  client never renders into. WebKit restarts a running animation when its box is rebuilt, which a change to `#app`'s
  or `body`'s `display` does, so `index.html` gives `body` the flex column `_theme.scss` gives it: keep the two in
  step, or the loader fades out and in again when the client's styles land. It shows from the page's first style until `#app` holds anything but
  `.game--loading`. The waiting screen adds only the notices under it, no way back: a failure ends on its own panel.
  A freshly dealt game start's board waits under the loader until it has shown `LOADER_MIN_SHOWN_MS`
  (`pageLoaderShownMs`, read from its draw animation), so it never blinks; a snapshot never waits, since its timers
  already run, and a hold ends with that fresh start (a failure, the first draw).
- A step, effect or render that throws ends the client as failed on the page, socket closed, error on the console;
  never leave the queue stuck. A protocol failure never throws out of the dispatcher, so a throw is a client bug.
- The game's keys listen on the board's root alone, so a render that removes or disables the focused control, or
  finds the focus on the page's body, gives it to the board; a panel's own focus takes it from there. Without this,
  every key goes dead once the opening screen's OK, a discarded drawn tile or a result's buttons leave the page.
- Each live step samples the motion gate (Animations on, no system reduced motion) once and gives that one sample to
  the discard preview's step and the clacks, so projection and sound never disagree.
- The clack stays confirmed-only: it is scheduled when the real discard arrives. An adopted preview's clack sounds at
  its predicted landing (send time + landing, on the driver's clock), or at once if the answer is later, and the next
  draw's tick waits the draw hold after that landing; a replaced one sounds at once with no hold after it. Sound never
  follows the board's late-flight restart. Clacks (or ticks) due within
  `TILE_SOUND_MERGE_MS` of each other sound once, so a burst of moves never stacks into one loud hit.
- Live and replay both schedule the yakuman announcement after the winning voice through `LandingClacks`.
  Muting, leaving or stepping past the win cancels the pending announcement.

## The replay page (`replay.ts`, `replay-input.ts`)

- A view holds no state machine: the page's screen and every transition are the replay slice's (`stepReplayPage`).
  The view stamps each input with the clock's time, draws the screen it gets back, runs the IO it asks for after
  drawing, and keeps one timer armed to `replayPageDeadline`. The board is the slice's `ReplayBoard`; the view adds only the page around it.
- It finds the slices' parts (round list, its toggle, the board's panel and notices, step buttons) only by the
  selectors and attributes those slices export, never by their classes.
- The address names position and viewpoint, never reading preferences. Its writes are throttled (`REPLAY_URL_WRITE_INTERVAL_MS`) and keep the page's other parameters (such as `debug`).
- A step button's press acts on pointer down or the key, so the click that follows is dropped; never let a step fire
  twice. Fields, input-method composition, modifiers and nested controls' own keys are never the page's.
- The load retries a 404 a few times: the game end reaches players before the server saves the replay.
- The observe page's requests are the screen's `fetch_observe` effects, one in flight under the view's one timer,
  sharing the load's abort so dispose and a retry drop an answer still on its way.
- Only a `DesyncError` while reading counts as a damaged recording; any other throw is a bug and shows the
  cannot-be-shown screen.
- A render that removes or disables the focused control returns focus to the root.
