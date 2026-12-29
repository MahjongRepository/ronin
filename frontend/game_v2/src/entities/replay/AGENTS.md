# Replay entity

Moving through a recorded game, saved or observed live.

- Every stop is a client timeline state; none is a table patched outside the dispatcher. Controls, round list,
  address and autoplay all move through the cursor functions over `buildNavigationIndex`. What makes a stop is
  `buildActionSteps`'; a turn move is the bottom seat's, so changing the viewpoint changes where it goes.
- The replay page's screen moves only through `stepReplayPage`: stamped input in, screen and requested IO out. It
  reads no DOM or clock and arms no timer; autoplay, a held button's repeat, a copy's notice, the observe
  stream's opening again, its countdown's redraw and its next sticker's end are deadlines in the screen
  (`replayPageDeadline`) that come back as ticks.
- `ReplayBoard` assembles the replay's `GameBoard` from `replayDisplay` and the loaded screen, as `PlayBoard` does
  the live one; it decides nothing. Its controls fill the live board's slots; none places itself.
- A loaded screen maps to its display through `loadedReplayDisplay`, and which of its fields the page draws is
  `screensDrawAlike`'s, beside `LoadedReplayScreen`: a field redraws the page unless named there as never drawn.
- While the page asks whether to leave (`confirmingLeave`) the reader's own inputs do nothing but answer it
  (`stepLoaded`); autoplay and an observed game go on behind. Asked over an observed game's countdown, the question
  stays open as the board takes the countdown's place.
- The opening seating (`startTable`) is never a stop. A replay whose address names no position opens on it; with the
  sound on every replay does, a linked one included, and the wheel never leaves it (the reason is
  `docs/game-client-look.md`'s, Sound).
- A step on to the next stop plays that move's sounds; a jump, a step back or a result's page plays none
  (`moveEffects`). On the same step-on test, `pendingSoundsAfter` says whether sounds still to sound land, stay or
  drop as the page moves. The sound setting is the live game's (`save_sound`), never one of the reader's settings.
- A click on the table is `table_click`, a step on. Which clicks are is `views/replay-input.ts`'s (`isTableClick`): the
  press started on the table and stayed put, so no drag and no step button's press ends in one.
- Which moves announce the calls they show (`ShownReplayCall.announce`) follows `docs/game-client-look.md`, Notices:
  none while the reader jumps, holds a step or turns the wheel. It is not `moveEffects`' step-on test, which a held
  Next and the wheel pass, so the two never share a condition.
- A result stages only where a move of one stop forward arrived (`steppedStop`); a jump, a link or a step back shows
  it settled (`docs/game-client-look.md`, Results). `resultPresentationAt` is that rule for the board, the wheel's
  hold and observe autoplay alike. Autoplay and a held button or key pause on every result page
  and at the last stop (`isPauseStop`), so a result is read before the next deal.
- Tile motion settles the previous stop before measuring the next, so rapid navigation never queues behind movement;
  backward steps, jumps and round changes show their destination at once (`docs/game-client-look.md`, Tile motion).
- A replay that stops short of the game's end, or was cut at a damaged record, says so on every stop.
- The tools' menu is `docs/game-client-look.md`, Replay. Beyond it:
  - It, the wall's panel and the round list never stand open together. The panel stands outside the controls' box,
    since the dora opens it while the reader hides the controls, and stays open while the reader steps or changes seat.
  - The panel's tiles are derived, never recorded: `wallProgress` replays the round's draws up to the shown stop over
    its wall. It tracks tiles by id, never by face, and tells a replacement draw by its tile (a rinshan or a retired
    one), since the draw event does not say so. In sanma a live tile stands in two rows, so a draw
    marks only the row it came from: an ordinary draw among the draws, a replacement draw among the replacements.
  - The coming draws read the whole round, not the shown step. After a `round_end` they go on with the possible
    ones: the untouched live tiles in turn, from the seat after the last to draw or discard. A recording cut before
    the round's end has none.
  - Under the seating neither the round list nor the hand's copy and analysis acts; the download is still offered.
  - The copy key leaves selected text to the browser.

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
- Its only controls are the next seat's view, in live play's band.
- A badge under the centre's wall count says it is live while the stream is; once the server no longer holds the game
  it keeps the board and its status links the saved replay.
- It plays as live play does: the `observe` motion cue and results always held.
- The game server paces it: each move plays the moment it arrives, with no buffer (`followed`), but for a result:
  each of its pages stands for its stages and a moment to be read (`observedResultHold`) even with the next deal
  there, and turns on a longer hold while none is. A viewer who joins at a result, or catches up on one, starts at
  its first page. More than `OBSERVE_CATCH_UP_STOPS` behind (a lost connection, a
  hidden tab, a next round that ran on under a result), it goes straight to the newest stop once no page of the result
  shown is left to read, so the lag of one result never adds to the next's. A whole round that ran under a result is
  skipped that way, its own result included, by design. Nothing the viewer does pauses it.
- A lost stream, or one silent past `OBSERVE_SILENCE_MS`, is opened again from its cursor. That limit must stay above
  the server's heartbeat.
- Its seats' stickers live on the `ObserveStream` and run on the page's clock apart from the cursor and autoplay, so
  one may show over a held result page, by design.
- Which key runs which command is `REPLAY_KEYS` (`model/replay-keys.ts`, the copy's `REPLAY_COPY_KEY` beside it): the
  page's key map, the controls' tips and the tools' hints and `aria-keyshortcuts` all read it, so a rebinding changes
  it alone.
