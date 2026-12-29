# Client entity

The dispatcher, its state, what the seat owes, desync recovery, play switches, seat scenarios and the live board.

## What the seat owes

- The seat owes at most one thing: a decision or a round confirm, never both. It owes only while its session holds
  the seat; otherwise every step drops it (`settledPending`), since the server re-sends every wait it still owes after
  admission.
- A decision opens only from a message with a wait id for the viewer's seat, while a round plays; an opening anywhere
  else is a `DesyncError`. It offers exactly what the server listed; the client judges only the discard rule
  (kuikae, riichi's drawn tile). The intent gate (`takesIntent`) is the one test of what may be played, so the board
  offers exactly what stepping the intent would send.
- After the viewer's pon or chi, the play decision opens on the server's `turn`, never on the meld. A reconnect
  snapshot opens no play decision: the server re-sends its opening message. It may restore an owed round confirm.
- Deadlines are display only: the client estimates the server's timer in logical time (re-sent waits backdated by
  their elapsed time) and never answers, confirms or arms a timer on expiry. Deadlines and held automatic answers
  count from the opening's release by the arrival pacer, not its receipt, so after a stall they run late by its
  queue time. An expired decision still takes one
  answer; the server decides by wait id whether it counts. Turns and calls use the same base-plus-bank
  countdown, reading the bank from each opening message or step reply rather than carrying a client-side reserve; an
  opening that names no bank gets no deadline rather than a guess.
- Opening riichi's or a call's choice sends `start_decision_step`, which changes no state. The server alone decides
  whether the step counts, and only its reply (`decision_step`) moves the deadlines.
- A refusal reopens a submitted decision only when it names the decision's wait id (`refusalOf`).
- A round confirm closes only on the next deal or the game's end. Its deadline is the timeout the round end names, never a count of
  result pages. A double ron confirms only from its last page.
- The start confirm is the same `RoundConfirm`, told apart by the table showing no round result (`startConfirmOf`).
  Only the opening screen's OK sends it; the result's confirm never does.
- **Automatic answers** (riichi's discard, Auto discard, Auto win) to a wait the client first sees are held, never
  sent on the opening message, so the board shows the tile before the answer acts on it: a plain draw stands a second
  in the hand, Auto win's ron waits for the discard it takes to land plus a pause, its tsumo for the draw to show plus
  a pause (`heldAnswer`, `model/intents.ts`). A held answer dies with its wait (answered, lost, disconnect, desync),
  with its switch turned off, or on the player's own press. Riichi discards ignore the switches. A kan, nuki or
  win offer stays the player's (Auto win may still claim the win), and a riichi turn with no offers shows no timer. The locked
  hand keeps its normal appearance: only kuikae and picking the declaration discard grey out restricted tiles.
- **Play switches** answer only a wait the client has not seen (`highestOpenedWaitId`, never taken from a snapshot),
  so one re-sent after a reconnect or reopened by a refusal stays the player's and no duplicate causes a second
  automatic answer. Auto win is one exception: it answers, at once and unheld, the opening sent right after a
  reconnect's snapshot naming its wait (`snapshotWaitId`, kept only across a session error), seen before or not,
  since the drop may have lost its answer and the wait's clock ran on; a win the server already took is never re-sent. A riichi hand's plain discard
  is the other: on such a wait it is held again from the re-sent draw, since that turn shows no timer and has one legal answer. Turning a switch on answers the decision open at that moment. `switchAnswer` is the policy;
  `withSwitches` (`model/dispatch.ts`) decides which deal or snapshot turns the switches off.

## Arrival pacing

- `model/arrival-pace.ts` is pure, like the dispatcher: immutable state, an arrival and a wake each return what to
  release now in order and the next wake, and no clock or timer. The live driver owns it and feeds it socket events
  with their receipt time; it keeps receipt time for its own rules, and the driver stamps what it releases with the
  release time, so `now` never runs back. Its rules are `views/AGENTS.md`'s (The live game).

## Desync

- A protocol failure (unparseable message, undecodable frame, a `DesyncError` from the table or decision, or a
  fallback that would have to guess) puts the client out of step. Any other throw is a bug and reaches the driver.
  Never add a silent fallback that guesses.
- Out of step the client owes and answers nothing, never resends, and lets only the snapshot, the game's end and the
  game's last round end reach the table. Only a snapshot puts it back in step.
- Resync requests are counted per page, never reset; past `MAX_RESYNC_REQUESTS`, or on a snapshot it cannot take,
  the page ends as failed. When to ask again is `ResyncRequest`'s (`model/types.ts`); a long wait for the players
  spends no requests.
- A snapshot or re-sent opening naming the wait of a submitted decision leaves it submitted: a wait is never answered
  twice.
- **Silence and round trip** are `GameSocket`'s (`shared/websocket`). The silence limit is `serverSilenceLimitMs`,
  which copies none of the backend's pacing; the round trip is page IO in `PlayUi`, never client state. The limit grows
  with the turn timer, so a dead connection is told apart by its unanswered pings instead, whatever the timer and whether
  or not the seat is held: a ping unanswered with nothing heard is a stall after `STALL_NOTICE_MS`, which only shows the
  notice (page IO in `PlayUi`, like the round trip), and a lost connection after `GIVE_UP_MS`, which the socket reports as
  a close and the session reconnects from at once. Any frame starts the count over, but not the ping's own age, since the
  page's moves may be stuck while the server is still heard: past `GIVE_UP_MS` the ping is a stall whatever arrives, and
  past `PING_GIVE_UP_MS` a lost connection. A stall ends only on a ping answered within `STALL_NOTICE_MS`, so the notice
  stands steady on a slow or one-way link, and a slow link that still answers is kept (its last round trip lengthens the
  give-up). A ping the server refused for its rate limit starts none and ends none. One timer looks at all of it
  every second at the latest, so a late look means that the page did not run: nothing is judged for `WAKE_GRACE_MS`, a
  bounded number of times, while the frames that waited are read. A socket given up is not closed until the seat is held on another or the
  session ends: its close could reach the server before the reconnect, as the player leaving.
- **Freezes** are reported to the server's log (`views/AGENTS.md`), never kept in client state.

## The opening screen

- The opening screen (`LiveClient.opening`; which message opens or closes it is `model/opening.ts`) is the
  dispatcher's, and a page shows it at most once, unless a start confirm comes owed after it closed. The first deal
  opens it, never the game start just before it, so its seating never grows its scores and OK once shown. No client
  deadline closes the start screen: the server times the start confirm out, and its `start_confirmed` (sent when a pause
  comes before the first draw) or the first draw closes it. A deal or snapshot under it changes only what its seating shows (`tableSeatingPanel`).
- The OK is the `confirm_opening` intent: the start confirm while the seat owes it, after which the OK stays in place,
  disabled, waiting for the others with the confirm's countdown running to 0; else (the resume screen, a seat the
  server does not await, a socket that dropped the confirm) a close that sends nothing, kept so the OK is still the
  gesture that unlocks the page's audio.
- It never speaks of sound. The page's audio unlocks inside its first user gesture (`index.ts`, `unlockOnGesture`
  around the Web Audio output's `unlock`), the OK's or any other, and no sound plays before the page's first
  activation.

## Calls and the live board

- A primary click or tap on the board's background never answers a decision or confirms or dismisses a round result.
  A mouse's double-click there may, while its setting is on: it never confirms a result, never acts inside the
  decision controls' box (its gaps let presses through), only does what its first click would have, and never answers
  a decision that opened too recently for that click to be meant for it (`OpeningNotice`); a mouse's press that recent
  on a decision control or the drawn tile is dropped too.
- Every key, right-click and double-click goes through `playShortcuts` and the same intent gate as the visible controls. One
  gesture does one thing: it closes the topmost UI, backs out of a selection, or answers one decision; a held key
  never acts twice, nor a double right-click (`SHORTCUT_SETTLE_MS`), while each new press of a key counts: two turn a
  double ron's page and confirm it. A result needs its explicit control, which takes
  the focus once its held panel shows (a hidden control takes none, `focusOncePanelShows`), or Space or Enter from the
  board, both dropped until the result itself, not a sheet over it, could be read (`PanelNotice`); a pointer's shortcut never confirms it. The final
  standings' OK goes by the same keys and the same wait. The settings menu is the exception and holds nothing back
  (`docs/game-client-look.md`, Settings). `playInput` owns the board's DOM listeners and cancels a press across an input scope change or
  disposal. The input settings (`InputSetting`) live in
  browser storage through the live driver's dependencies, apart from the replay's controls; turned off, a right-click does nothing, yet never opens the browser's menu where it would
  have acted.
- The keys (`model/letter-keys.ts`) go by physical place (`KeyboardEvent.code`), so they
  play the same whatever language the keyboard types, an input method's `Process` key outside a composition
  included. A key only picks: a tile (`ArmedTile` by key) or a control (`PlayUi.keyAction`), taking the board's focus from
  any control, so neither the Space nor an Enter that follows presses another control; Space, Enter, or the pick's own key again, sends the
  pick, once per press, never on its release, and L only closes or steps back, never answers. Escape does the same and, with nothing to step back from and no panel shown, passes a call,
  never while ron is offered, within `SHORTCUT_SETTLE_MS` of the last step back or pass (a close a menu or dialog took itself included) or before the offer could be seen;
  it never discards. With nothing picked, Space
  picks the drawn tile or the pass (`spacePick`) and Enter nothing, so tsumogiri and a pass are Space twice, never while a win is offered. A choice (a call's tiles, riichi's discard)
  opens at once, since stepping back undoes it. The arrows move that same pick along the row (`neighbourPick`), never
  the DOM focus, so the lifted tile is always the one sent. The focus moving to a tile or a decision's control (Tab, a
  screen reader) drops the pick, and Space and Enter then press what is focused. A pick never outlives what it was for: a control's drops with its
  wait, a tile's with an open call or a newer decision offering tsumo (`dropsKeyTile`), and either on a key mapped to
  nothing or the page losing the focus. A tile carried into a turn plays only on a Space or Enter the turn could have been
  seen for (`OpeningNotice`).
- Each meld kind has one call button; several offers open a tile picker scoped to the wait
  (`docs/game-client-look.md`, Decisions).
- Leaving while the seat is held hands it to an AI, or ends a test game, so the page asks first (`LeaveConfirm`); Stay is the primary
  action and takes the focus. A replay asks through the same `LeaveQuestion`, its state the replay page's own.
- Submission closes the controls and starts no callout: only the server's resolving event does (`eventCalls`,
  `entities/table/lib/callouts.ts`). A reconnect restores the board silently.
- `playDisplay` maps the whole client state for the live board. `PlayBoard` only renders it; its view state is `PlayUi`, whose
  per-decision parts are keyed by wait id so a newer decision never inherits them; a finger's lifted tile is keyed by the
  deal instead, since a lift off the turn counts as the first tap once the turn comes. A decision opens before the board shows its tile and
  controls (their hold), so a press too early to have noticed the decision puts the tile down instead (`OpeningNotice`),
  timed from the frame that shows it and the press's own timestamp, per decision and never per input scope, and a
  right-click answers nothing until both show. `PlayUi` moves only through
  `stepPlayUi`, which every driver calls after each step (a command, an intent once stepped, the client stepping on
  its own, the tile sprite) and never from a draw, so a render is a function of (state, ui) alone.
- A mouse never leaves the focus on a board control: `playInput` keeps the board focused through the press, since a
  focused switch or plate would take the next Space from the hand. What a control opens (a call's choice, a plate's
  sticker control) takes the focus only when that control held it, so only a keyboard's Tab user is moved.
- Focus moves by `data-focus-key`. A control renders its own key and its groups' keys (`focusKeys`); focus is found
  by key under the board's root (`focusByKey`), never by reading classes or ARIA back from the DOM.
- The panel over the board is `PlayDisplay.overlay`, chosen by the mapper in one precedence (`PlayPanel`) with whether
  it blocks the board. Components only render the panel they are given; where it stands is GameBoard's, never a
  page's.
- Sounds are never `ClientEffect`s: `soundCues(before, after)` reads them off two consecutive states, so scenarios and timelines stay silent
  and a snapshot plays nothing; `staleSounds(before, after)` says which sounds still to sound a step leaves stale. Only the live driver plays them,
  while `PlayUi.soundOn`. A move's part (`moveSoundCues`) is the replay's too.
- The dispatcher advances the board's motion cue only when the table changes other than by a prompt, marking reconnect snapshots and loss of
  step as resets, so a countdown or UI redraw cannot restart a tile's animation. The board's measurements are the
  table slice's (`entities/table/AGENTS.md`).
- The viewer's own sent discard is a presentation-only preview in `PlayUi` (`model/discard-preview.ts`), started by
  `stepPlayUi` from the facts `stepPreviewedClient` adds to a live step, only while the step's motion gate is on
  (`views/AGENTS.md`, The live game (`game.ts`)), never from the submitted status alone (it survives a resend). `playDisplay` shows the
  table with that discard applied; `LiveClient.table` never holds it. It lives only while its wait stays submitted and
  the table unchanged, since the projection throws on a tile not in the hand. Its step's outcome (`stepDiscardPreview`) travels beside the
  motion cue. A sent discard or riichi keeps its decision's `decisionCapacity` until the answer
  closes the decision, so the send re-solves no board geometry in the render its flight starts.
- The own row's order is the view's (`PlayUi.handOrder`, `model/hand-order.ts`), keyed by the deal, never the table's
  or the server's: a drag (`ui/hand-drag.ts`, driven by `playInput`) or turning *Auto sort* sets it, and `playDisplay`
  lays the row by it. A drag sends nothing: the click its release brings, the release of one put back and that of a
  press that strayed past the drag's threshold without dragging are dropped, no key or click acts while a tile is
  held, another finger's touches leave the drag alone, and its start drops a finger's lift, so it never plays or lifts
  a tile. The order follows the row as the board shows it, a sent discard's projection included, and keeps the place
  of a tile that left, so a refused discard comes back where it was, unless a drag or turning sorting off while it
  was pending replaced the order with the row as shown; then it rejoins at the right end. The standing hand keys its slots by tile id, so a moved tile keeps its
  node and the focus on it.
- The notices' and calls' live regions announce each notice and call once, never each second or redraw, so they are
  never `role="status"`, which is atomic and re-reads the whole region; a one-line status label may be.
  Every `GameBoard` keeps the calls' region; a showing's `announced` decides whether it is read (always on live, per
  move in a replay).

## Scenarios

`runSeatScenario` and `seatScenarioFromTranscript` take expected effects only from the transcript and the contract,
never from the client logic under test, so an early, late or missing automatic send is a mismatch.
