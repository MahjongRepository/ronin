# Replay entity

Moving through a recorded game, saved or observed live.

- Every stop is a client timeline state; none is a table patched outside the dispatcher. Controls, round list,
  address and autoplay all move through the cursor functions over `buildNavigationIndex`. What makes a stop is
  `buildActionSteps`'; a turn move is the bottom seat's, so changing the viewpoint changes where it goes.
- The replay page's screen moves only through `stepReplayPage`: stamped input in, screen and requested IO out. It
  reads no DOM or clock and arms no timer: whatever must happen later is a deadline in the screen
  (`replayPageDeadline`) that comes back as a tick.
- `ReplayBoard` assembles the replay's `GameBoard` from `replayDisplay` and the loaded screen, as `PlayBoard` does
  the live one; it decides nothing. Its controls fill the live board's slots; none places itself.
- The opening seating (`startTable`) is never a stop. A replay whose address names no position opens on it; with the
  sound on every replay does, a linked one included, and the wheel never leaves it (the reason is
  `docs/game-client-look.md`'s, Sound).
- The replay's sounds follow the live game's sound setting (`save_sound`), never one of the reader's settings.
- Which moves announce the calls they show (`ShownReplayCall.announce`) follows `docs/game-client-look.md`, Notices:
  none while the reader jumps, holds a step or turns the wheel. It is not `moveEffects`' step-on test, which a held
  Next and the wheel pass, so the two never share a condition.
- `resultPresentationAt` alone decides whether a result stages or shows settled, for the board, the wheel's hold and
  observe autoplay alike (`docs/game-client-look.md`, Results; its Pause stops are `isPauseStop`'s).
- Backward steps and round changes show their destination at once, as jumps do (`docs/game-client-look.md`, Tile
  motion).
- A replay that stops short of the game's end, or was cut at a damaged record, says so on every stop.
- The tools' menu is `docs/game-client-look.md`, Replay. Beyond it:
  - It, the wall's panel and the round list never stand open together. The panel stands outside the controls' box,
    since the dora opens it while the reader hides the controls, and stays open while the reader steps or changes seat.
  - The panel's tiles are derived, never recorded: `wallProgress` replays the round's draws up to the shown stop over
    its wall. It tracks tiles by id, never by face, and tells a replacement draw by its tile (a rinshan or a retired
    one), since the draw event does not say so. In sanma a live tile stands in two rows, so a draw
    marks only the row it came from: an ordinary draw among the draws, a replacement draw among the replacements.
  - Under the seating neither the round list nor the hand's copy and analysis acts; the download is still offered.

## Address

The page's query names what it shows, `/play/history/{game_id}?seat=&round=&step=`, all zero-based whole numbers
(`model/replay-address.ts`):

- `seat` is the seat at the bottom of the table (default: the recorded first dealer's), `round` the recorded deal
  (repeats counted), `step` the position in that round (0 its deal; the game's end is the last round's last step).
- A bad `seat` falls back to the default, a missing or bad `round` to round 0's deal (its `step` ignored), a bad
  `step` to its round's deal (`resolveReplayAddress`).
- The page keeps the query on the position shown with `history.replaceState`, so the address bar is the share link
  and Back leaves the replay. Its writes keep the page's other parameters (such as `debug`).
- It never names a result page (a link opens a result at its first page) and never carries the reader's settings
  (hidden hands, marked tsumogiri), so a shared link imposes neither.

## Observed game

The observe page plays the same replay, read from the observe stream (`docs/architecture.md`, Game client contract,
Observing) and read on as records arrive, keeping the view, the reader's settings and autoplay.

- Each message decodes and steps only its own records (`readReplayTimelineOn`), never the stream from its start
  again; the result equals a read of the same bytes whole.
- Only that source may lack the seed.
- It never reads or writes the address, opens with autoplay on and no seating, and takes no move of the cursor from
  the viewer (keys, wheel, round list, result pages).
- Its only controls are the next seat's view and the tools' menu, in live play's band.
- A badge under the centre's wall count says it is live while the stream is; once the server no longer holds the game
  it keeps the board and its status links the saved replay.
- It plays as live play does: the `observe` motion cue and results always held.
- The game server paces it: each move plays the moment it arrives, with no buffer (`followed`), and nothing the viewer
  does pauses it. Only a result holds the page, each of its pages for its stages and a moment to be read
  (`observedResultHold`), even with the next deal there. Once read, a page too far behind (`OBSERVE_CATCH_UP_STOPS`) goes
  straight to the newest stop, so the lag of one result never adds to the next's; a whole round that ran under a result
  is skipped that way, its own result included, by design.
- A ranked game comes hand by hand: the server holds a hand's moves until the hand ends, and each still waits out the
  delay. When a hand longer than the delay ends, only its moves already older than the delay arrive in a batch, where the
  page may skip ahead (`OBSERVE_CATCH_UP_STOPS`), which is accepted; the rest follow, each on its own delay. Until the
  first hand ends, the waiting table says so (`handByHand`).
- A lost stream, or one silent past `OBSERVE_SILENCE_MS`, is opened again from its cursor. That limit must stay above
  the server's heartbeat.
- Its seats' stickers live on the `ObserveStream` and run on the page's clock apart from the cursor and autoplay, so
  one may show over a held result page, by design.
