# Views

The route views: the live game's driver, the replay page and the storybook.

Keys listen on the view's root alone, so every render goes through the view's focus-keeping render
(`renderKeepingFocus` in `game.ts`, `keepFocusInside` in `replay.ts`): a render that removes or disables the
focused control gives the focus back to the root, or every key goes dead.

`index.html`'s page loader (tile backs and the lobby's line) stays up until a page's content is ready: while `#app`
is empty, and while every element the view draws there carries `page-loading`. The live game and the replay set it
on their root until the board or a failure panel is drawn, and show no loading text of their own: the replay's
loading status is for assistive tech alone, and what either adds under the loader's line is a notice (the live
page's, the replay's wait to be saved).

## The live game (`game.ts`, `game-page.ts`)

- Until the table holds a game (the first deal or a snapshot) and while nothing ended the session, the page draws
  the client slice's `WaitingScreen` in the board's place, never an empty board: the deal brings the board in
  whole, its opening screen with it. The waiting screen adds only the notices under it, no way back: a failure
  ends on its own panel.
- The board also takes a focus found on the page's body (a page opened mid-game); a panel's own focus takes it
  from there.
- Each live step samples the motion gate (the Animations switch) once and gives that one sample to
  the discard preview's step and the clacks, so projection and sound never disagree.
- The clack is confirmed-only: it is scheduled when the real discard arrives, never by the preview, for the landing
  the driver's clock predicts. When a busy page makes the board start a flight again from its source
  (`restartLateFlight`, `entities/table/ui/board-motion-player.ts`), the picture lands later and the clack keeps its
  time.
- A call's tiles settle after no fixed time, so the board announces when as they take off (`followCallGathers`), and again
  if it starts them over: the draw tick after a kan or a North sounds as the board shows the replacement, and a North's
  clack as its own flight ends.
- A decision chime sounds with the tile its decision is about: a turn's with its own draw's tick (at once with
  motion off, where the board holds no draw), a call's with the discard clack still landing, a chance to rob a kan's as
  the kan's tile lands (the time the board announces), else at once.
- Live and replay both schedule the yakuman announcement after the winning voice through `LandingClacks`; muting,
  leaving or stepping past the win cancels it.
- **Freezes.** `FreezeReports` keeps what froze the game for the player and tells the server's log, one `FREEZE` message
  per pong while the seat is held, so one that cost the socket is told on the next. Its causes never mix: `network` is
  the server not answering in time, from a stall or a drop until the seat is live again, with what still came over the
  link (`dead`, `one_way` when messages came but no answer, `slow` when answers came late; what only the end brought is
  a dead link's backlog). `one_way` takes a frame that came after the unanswered ping's pong was due, twice the last
  round trip, so that none already on its way counts. It errs toward `dead`: a one-way link on which the server had
  nothing more to send shows no frame. The other error is rare, a dead link whose messages come back well before its
  pong. It starts at the last word before the silence or at the first ping after it, up to `PING_INTERVAL_MS` after the
  link broke; `page` is this page's event loop stuck in view (`shared/lib`'s `watchPage`). A hidden page and a sleeping
  device are neither, and time out of view counts in no freeze. A freeze keeps the outcome it ended with and says how
  long ago that was. The page keeps a bounded number and says how many it dropped; a reload forgets them. Outcome and
  link tell only of the time the report covers: a page freeze takes the seat's state as it ended, and what came before
  the page's return says nothing of the link.
- **Arrival pacing.** Every socket event (messages, transport open, close and error, undecodable frames) enters the
  client slice's arrival pacer before the dispatcher; intents, ticks and the handoff's recovery go straight in, and
  the round trip only redraws. In normal play the pacer passes each event through at once, so it adds no delay. It
  starts holding only on a compressed edge, a draw, draw notice or meld received sooner after a discard than the
  server's discard hold allows; then a discard, a meld, a North set aside or the viewer's own draw takes one beat (a
  tile flight and a short rest) and everything else at the head follows at once, so an opponent's draw notice takes no beat of its own.
  It jumps, releasing the whole queue in order at once, past a few queued beats or an old head, on a move that shows
  the viewer's wait was already resolved, and on a boundary (a message that replaces or ends the hand in play, or the
  transport failing), which comes after every move queued ahead of it. After a jump on the bound or the age, the rest
  of the same burst passes through. The held state is never stepped: the dispatcher's state is always the one shown. A
  release is stamped at release. One of more than one beat move is stepped in one settle, so one render, and the board
  snaps; one of at most one beat move is drawn event by event, because the board skips the flight of a render that
  carries two changes, such as a discard and the draw notice behind it. A release during a running drain joins that
  drain's one render. The driver arms the timer when an arrival parks, since no settle follows, and a wake releases
  before the tick. A replaced socket resets the pacer and drops what it released but was not yet stepped.

## The replay page (`replay.ts`, `replay-screens.ts`, `replay-input.ts`)

- A view holds no state machine: the page's screen and every transition are the replay slice's (`stepReplayPage`).
- It finds the slices' parts (round list, its toggle, the board's panel and notices, step buttons) only by the
  selectors and attributes those slices export beside the component that renders each (`*_SELECTOR`,
  `*_ATTRIBUTE`), never by their classes, so a slice can restyle without breaking the page. Change a constant and
  its component's markup together.
- What the address carries is the replay slice's rule (`entities/replay/AGENTS.md`).
- A step button's press acts on pointer down or the key, so the click that follows is dropped: a step never fires
  twice. Fields, input-method composition, modifiers and nested controls' own keys are never the page's: both pages
  ask `shared/lib`'s `isOthersKey`, and Shift, which the replay takes and live play leaves alone, is each router's own.
