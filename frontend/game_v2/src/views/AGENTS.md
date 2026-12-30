# Views

The route views: the live game's driver, the replay page and the storybook.

Keys listen on one element alone, the board in the live game and the page's root in the replay, so every render goes
through the view's focus-keeping render (`renderKeepingFocus` in `game.ts`, `keepFocusInside` in `replay.ts`): a render
that removes or disables the focused control gives the focus back to that element, or every key goes dead.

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
- Each live step samples the motion gate (the Animations switch) once and gives that one sample to
  the discard preview's step and the clacks, so projection and sound never disagree.
- The clack is confirmed-only: it is scheduled when the real discard arrives, never by the preview, for the landing
  the driver's clock predicts. When a busy page makes the board start a flight again from its source
  (`restartLateFlight`, `entities/table/ui/board-motion-player.ts`), the picture lands later and the clack keeps its
  time.
- A call's tiles settle after no fixed time, so the board announces when as they take off (`followCallGathers`), and
  every sound that waits for them follows that announcement; the constants in `LandingClacks` are only a first guess.
- **Freezes.** `FreezeReports` keeps what froze the game for the player and tells the server's log, one `FREEZE` message
  per pong while the seat is held, so one that cost the socket is told on the next. Its causes never mix: `network` is
  the server not answering in time, `page` this page's event loop stuck in view; a hidden page and a sleeping device are
  neither. What the link showed errs toward `dead`, which claims only that nothing showed life. How a freeze is counted
  is in the docstrings of `freeze-reports.ts`, `shared/lib/page-watch.ts` and `shared/websocket/websocket.ts`.
- **Arrival pacing.** Every socket event (messages, transport open, close and error, undecodable frames) enters the
  client slice's arrival pacer (`entities/client/model/arrival-pace.ts`) before the dispatcher; intents, ticks and the
  handoff's recovery go straight in, and the round trip only redraws. In normal play it adds no delay. It holds only a
  burst, one that begins with a move received sooner after a discard than the server's discard hold allows
  (`COMPRESSED_EDGE_MS`), so that its moves show one by one; an opponent's draw notice takes no beat of its own. The
  held state is never stepped: the dispatcher's state is always the one shown. The queue is bounded in length and age,
  and it is released whole, in order, on a move that shows the viewer's wait was already resolved, on a message that
  replaces or ends the hand in play, and on the transport failing. A release of at most one beat move is drawn event by
  event, because the board skips the flight of a render that carries two changes, such as a discard and the draw notice
  behind it; a longer one is stepped in one settle, so the board snaps.

## The replay page (`replay.ts`, `replay-screens.ts`, `replay-input.ts`)

- A view holds no state machine: the page's screen and every transition are the replay slice's (`stepReplayPage`).
- It finds the slices' parts (round list, its toggle, the board's panel and notices, step buttons) only by the
  selectors and attributes those slices export beside the component that renders each (`*_SELECTOR`,
  `*_ATTRIBUTE`), never by their classes, so a slice can restyle without breaking the page. Change a constant and
  its component's markup together.
- What the address carries is the replay slice's rule (`entities/replay/AGENTS.md`).
- Fields, input-method composition, modifiers and nested controls' own keys are never the page's: both pages ask
  `shared/lib`'s `isOthersKey`, and Shift, which the replay takes and live play leaves alone, is each router's own.
