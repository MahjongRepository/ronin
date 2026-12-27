# Table entity

The game table model and board UI. `entities/client` steps it; views read the tables it produces.

## Model

- `applyEvent` is the table's only transition: readonly state in, a new table out. Nothing in this slice folds a
  sequence of events; the client's dispatcher does.
- The table holds what its source showed, never a second model per source: a live seat knows only its own tiles, so
  other hands are counts; a replay shows every hand. Another seat's draw moves the table when its notice arrives,
  never inferred from a later discard.
- A kan is the server's meld event, which comes before anyone may rob it (chankan); the client never builds a kan
  from a prompt or a result.
- A game's mode (`TableState.mode`, a `GameMode` of `shared/game-mode`) enters with the game start or the snapshot,
  never later, and code asks it for the property it needs, never which mode it is. Every later event that lists the
  seats must list as many as the mode has, else it is a desync; only a table out of step takes a game end as it comes.
- A North set aside (nuki) is `PlayerState.norths`, never a meld and never a kan. It leaves the hand closed and stays with its
  declarer when a ron robs it. It is open to ron as a discard is, until the replacement draw passes it, a kan dora
  turned in between included.
- A closed kan is open to ron too, but only for a kokushi, so its tile passes only a seat whose shown hand is a kokushi
  tenpai. A live table knows no other seat's hand, so it records no such pass for them.
- After a reconnect the tile open to ron comes back only with the viewer's re-sent prompt: the snapshot does not name it,
  so a seat the server asks nothing records no pass of that tile.
- **Out of order is a desync** (`PHASES_TAKING`). A handler that meets an impossible state throws `DesyncError`,
  never returns the state unchanged: the live client recovers from that error alone (`entities/client/AGENTS.md`,
  Desync).
- **What the server settled is the server's**, worded by the client and never recomputed or worked back from points,
  han or yaku ids: scores, placement and uma/oka, the limit's name (`handLimitName`), a yaku's yakuman count, each
  winner's honba bonus, what a liable (pao) seat pays, the leftover sticks (`WIRE_KEY.LEFTOVER_RIICHI`, never the
  table's count), a riichi's deposit, the sticks a round end leaves, a round's number within its wind
  (`roundInWind`), a chankan prompt's kan type and the live wall's count at a round start or reconnect snapshot. A
  pao assigned changes nothing the table shows; the result names the liable seat.
- A round end's wire `scores` are pre-payment and post-deposit: settle each player at that score plus
  `scoreChanges`, never from the prior state, so a deposit is never deducted twice. A snapshot's scores hold every
  deposit and a game end's standings the leftover sticks paid; take both as they are. A score map missing a seat is
  a desync.
- A result's dealer, dora indicators and nagashi seats come from the round end, never the table, so a result shown
  out of step (`inStep`) is still right. The client computes only three things of a result: a ron's robbed kan or
  nuki, read from the loser's melds and Norths (a table out of step that missed either shows that ron as dealt in); a shown hand's
  furiten, `isFuriten` over the seat's discards and passed tiles (the live viewer's by `isViewerFuriten`), which a
  table out of step leaves unnamed; and the waits a draw or a win shows, from the round end's own hands.
- The live viewer's furiten is the server's flag, except while its own discard is the latest: then `isViewerFuriten`
  judges it, since the flag comes after that discard and never while a prompt on a round's last discard is open.
  A reconnect's snapshot carries the viewer's flag but none of the passes, so the live viewer's own shown hand and pointed discard take `isViewerFuriten`: `isFuriten`, or the server's flag while
  the seat is in riichi. The server sends the flag only while the round goes on, so after the seat's own discard ends
  the round it can predate that discard; only a riichi hand's waits and furiten hold to the round's end, and the
  declarer whose fourth riichi ended the round takes no flag in its result. Another seat's shown hand keeps the passes the table saw. `isFuriten`, a replay's whole rule, must agree with the engine: a
  tile joins the other seats' `passedKinds` only once the game moves past it (a draw, a call or an accepted riichi),
  never at its own discard or added kan, so a seat about to win is not furiten. They are judged by the hand
  they passed, so the seat's own kan or nuki first turns a wait among them into `hasMissedWin` and empties them (a closed kan or a nuki in riichi on a hand
  the table does not know keeps them: the waits cannot have changed, and a revealed hand judges them), and a pointed
  discard never judges them by the hand it leaves. Passing a tile computes no waits: a replay's load pays for every tile.
- The latest discard is the server's on reconnect (the snapshot's `latestDiscardSeat`,
  `WIRE_KEY.LATEST_DISCARD_SEAT`); the client never infers it. Any draw ends it.
- The board marks no tile playable and no offer source: that is the client mapper's.
- The table keeps the recorded aka-dora flag (`hasAkadora`) and every board and result tile mapper passes it: the
  mappers default it to true, so a mapper that forgets it shows red fives a game without them never had.
- Replay records decode only through the lazy replay route (`model/replay-codec.ts`; the format is
  `docs/replay-format.md`). The numeric metadata registry mirrors the Go server's (`backend/game/internal/wire`);
  `tests/entities/table/model/replay-file.test.ts` reads that package's `replay-format-golden.json`, which pins both.

## Board motion

Its look is `docs/game-client-look.md` (Tile motion).

- Motion is presentation only. The player's Animations switch alone turns it off (`data-motion` on the board, the
  `reduced-motion` mixin); the system's reduced motion only sets the switch until the player flips it
  (`motionSettingStore`), so nothing on the board reads the media query. It never delays the table, decisions or server
  input: a hold delays only the picture of a draw, the viewer's, an opponent's or the round's opening one, and the
  wall count beside it and the waits' copies left, which drop as the held tile shows (`CountHold`), never at the discard before it. A deal
  drawn with its opening draw has no earlier count on the board, so the wall's is counted back by that one tile
  (`wallCountShowing`). A new decision's controls, its timer included, hide until the tile it is about shows, the
  viewer's held draw or the last tile still in flight (`ControlsHold`), once per wait id; the decision itself is open
  and its time runs. Holding
  server input back after a stall is the live driver's arrival pacing (`views/AGENTS.md`), apart from motion: it
  delays the event itself, so the picture never lags the state.
- The mapper preserves physical tile ids across hands, rivers and both tiles of a kan's stack; concealed hands
  keep anonymous slots, never invented ids, and an id reused in a new round never animates from its place in the
  previous round. Motion keys a face-down hand tile by its slot even when a replay or a watched game knows its id, so
  a hidden seat moves the same in live play, watching and replay.
- `animateBoard` follows `sizeBoard` on GameBoard's root, so destinations are measured after the geometry is
  written. How a live board's own-discard preview starts, keeps or cancels motion is `followPreview`
  (`ui/board-motion-directive.ts`).
- Motion is planned only when the cue's sequence moves on. A board that changes under the same cue (a watched game's
  stop gaining a later record) lays the sticks of newly accepted riichi and moves no tile.
- Native effects detach before lit changes the DOM and rebind by physical tile key with their timing preserved; a
  concealed tedashi's pending close ends at once when that seat's hand changes, while a call's close, which has no wait,
  runs on through the replacement draw, and a discard during it moves a whole face-up hand at once.
- A delayed slot motion is never a WAAPI `delay`: it waits paused at its start and a cancellable timer releases it,
  one timer per distinct wait of a played plan, so a hand's slots start together. The release sets its start time to
  the timeline's current time and never uses `play()`: WebKit keeps the creation start on `play()` while another
  animation runs, so the slide would finish at once. Release timing runs on the `performance.now` timeline, never
  `browserClock`.
- A motion's curve and timing are the planner module's (`motionCourse`, `motionLength`, `releaseWait`, `holdLeft` in
  `lib/board-motion.ts`); a player only turns a course into keyframes.
- A settling motion (a return, a close) rests for its first 50ms inside its own keyframes and is released that much
  early: iOS Safari shows a newly started transform animation about three frames in, and a wait before the start (a
  `delay`, a timer) does not shrink that first step, only stillness inside the running animation does.
- A snapshot measures places and copies no tile, except the concealed hands' backs in the one taken before an
  update, which a reveal shows after lit reuses their nodes; a flight copies its destination tile once the plan is
  known, before any player changes the board.

## Round result

A round result shows as its `ResultPresentation` says, the one rule for live play, a replay and an observed game
(`docs/game-client-look.md`, Results); its stage timing is `resultStages` (`lib/result-stages.ts`). Only its first
showing stages, and "first showing" is a DOM fact, not state: the overlay's hold animation still running
(`firstShowingAt`, `ui/result-stage.ts`), since a reopened result keeps the state that staged it. A page or
viewpoint turned, motion switched off or the stages ending settles the root and the counts for good, so every seat
card keeps one element per figure (an empty change hides itself). A page's stages are its display's
(`resultPageStages`), whose `end` also times how long a watched game keeps the page.

While a result shows, the centre keeps the scores and stick count from before its payments, in live play, a replay and
an observed game alike (`tableUnpaidUnderResult`): they change only on the next deal or as the final standings show.
Only the display is held back; the table's own values are settled at the round end.

## Geometry

- The board's measurements are the slice's: `lib/board-geometry.ts`'s `boardGeometry`, a pure function from the
  board's box and the slots its page fills to a frozen result (its facts in `lib/board-constants.ts`, the river's
  rows in the tile slice's `river-shape.ts`), and `ui/board-geometry-directive.ts`'s `sizeBoard` on GameBoard's
  root, the one place that measures the board and writes the result. `boardGeometry` composes the
  `lib/board-geometry-*` modules, which import downward only: the frame (the box classified, the chrome), the
  table's measures, the decisions and the controls, the replay's controls, then each family's solving and its shell.
  What it lays out is the spec's
  (`docs/game-client-look.md`, Composition (decisions) and Proportions); how CSS reads it is `styles/AGENTS.md`'s.
- `lib/strip-layout.ts`'s `stripLayout` lays out a strip's melds from what it holds. `sizeBoard` takes it beside
  the slots and never hands it to `boardGeometry`, so contents never move a place.
- The set-aside Norths' places are made by `lib/board-geometry-norths.ts` over the finished `boardGeometry`, which
  knows nothing of them, and only for a mode that sets Norths aside, so no other mode's board can move for them: it
  moves and lengthens the own row and the strips' lines, and `stripLayout` lays the tile on them (`keepsNorth`, laid or
  not). They are never `StripContent` melds, which would take their tiles off the hand's reserved reach. Every North laid
  stays drawn on the one place, so a new one flies in over the last. Where the reader's setting puts them by the plates
  (`NorthsPlace`), `lib/board-geometry-north-racks.ts` lays racks over the same finished board instead, as areas of
  their own, and moves nothing else: a board takes one of the two passes, never both, so a change to the plates, the
  rivers or the decisions has to leave room for the racks too.
- A seat's side of the screen comes from `seatPosition` (`lib/seat-position.ts`, over `sidesApart` of
  `shared/game-mode`), never from its turn distance or an array's index: a mode with fewer seats leaves the last chairs
  from the first dealer vacant, on whichever side the viewpoint puts them. A board's `players` and `nameplates` name
  their `position` and list only the taken sides, the bottom one first. `firstDealerSeat` is a placeholder until a game
  start or a snapshot, so no seat is placed before one.
- GameBoard never binds `style` on its root, which would clear what `sizeBoard` wrote.
- The board has no camera (`docs/game-client-look.md`, Principles). `lib/table-view.ts`'s `tableView` and the values
  it emits (`boardViewValues`, `surfaceViewValues`) are a seam kept on purpose for a later camera, not dead code:
  only its projection is inactive, and it carries the desktop `table-top` offset and the callout and sticker
  anchors.
- Nameplates use the shell geometry directly, so their anchors track the hand areas on resize and stay fixed
  throughout play.
