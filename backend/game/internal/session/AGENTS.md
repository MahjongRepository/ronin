# Session

`internal/session` runs the live games the lobby creates. This file is the reference for a game's life in
detail; `docs/architecture.md` (Game server: a game's life) has the state diagram and the graceful stop's
order.

## Ownership and steps

* One goroutine owns each game, from its creation to its finalizer: participants and their
  connections, the engine game, the wait, the pause, the timers and the replay records. Sockets,
  timers, lobby calls and AI agent answers reach it only as steps on its channel, one at a time, so
  no step interleaves with another and game state takes no lock.
* A step never blocks on a client or an agent: sends and closes only queue on the `Connection`, and
  an agent decides on a goroutine of its own. Join and Reconnect return once their step ran, bind
  included, so the socket's next message finds its connection bound, and no game step may wait on a
  socket's reader.
* The `Manager` is the registry: games, tickets, connections and the participant each is bound to,
  behind one mutex that only its own methods take. What spans games happens under it in one step: a
  creation with its checks, an end claim releasing the game, its tickets and its connections, a
  binding against an eviction. No step holds it while it waits on a game.
* A timer's firing is a step carrying the token it was armed with, and is dropped when the timer was
  cancelled or re-armed meanwhile: in Go a cancel races its callback. Every time comes from the
  `Clock` (`Config`), virtual in tests through `testing/synctest`.
* A step that fails or panics fails its game, the one server-fault path; a connection's failed step
  that did not seat it is closed with 1011 on its own.
* `Manager.Settle` waits until every posted step, every agent call and every claimed end's
  finalizer ran. Only a caller that is the session's one source of work may use it: a harness
  driving the session on a Clock whose timers it fires itself, which settles before it reads what
  clients got or moves its clock on. Under it the agent must answer without waiting: an agent call
  waiting on anything, its ctx included, holds Settle, since the agent's deadline fires only when
  the harness moves the clock.

## Seed, roster and options

* The session owns the seed and the roster. It draws each game's seed and seats the participants by
  the seed's seat permutation, or, created with `fixed_seats`, in wind order from the seed's first
  dealer, by input order either way, never by name (`docs/rng.md`); the engine gets only the seed.
* A game's ruleset is fixed at its creation, before anyone is seated, and the session takes its seats, their
  order and the listed names from the ruleset's table. `gameTypeOf` (`start.go`) is the only mapping to the
  stored type. Nothing else in the session asks for the mode.
* A participant is keyed by its ticket for the whole game and seated once, at the start, and its
  turn timer lives as long as it does, so its bank survives a disconnect.
* The session owns the game's options (`messaging.GameOptions`), what the table's players are given
  that no rule of the game reads: the engine never sees them, the game start and the reconnect
  snapshot carry them whole under `GAME_OPTIONS`, and a replay records none. A new option is a field
  there and a key inside that map.
* A ranked game's options differ per recipient (`optionsFor`): everyone gets the table's ranks and bot levels, and only
  the recipient its own points and outcomes. They come from the ranks read at the
  start (`registeredProgressBySeatAtStart`), on a reconnect too. `g.options` is shared, so nothing of a recipient goes
  into it.

## Pending games and the start

* A user plays a game from its creation, pending included, until its end is claimed or Shutdown
  empties the registry, disconnected or not: the lobby's per-user lookup and the refusal of a user
  already playing answer from this.
* A ranked game's users stay refused for a new game past that, until its finish write has its last answer
  (`settlingUserIDs`), so no game starts on a rank about to change. The lookup and the games list do not name them.
* A withdrawn game id is refused for a ticket's lifetime (24 h): the lobby withdraws a creation it got no
  answer to, and that creation may still arrive.
* The start row claims the game id: it is written once on the goroutine after the engine game is
  built and before anything of the game is published, and a conflict or a failed write fails the
  game before play. A ranked start first reads the registered players' ranks, once
  (`registeredProgressBySeatAtStart`; a seat it lacks is a bot's), and fails with no row when it cannot
  read the accounts or a rank.
* The session calls `engine.Game.Begin` only once every seat confirmed the start or its timeout
  confirmed for them, so the start screen shows over the dealt table.

## Connections and claims

* A connection must authenticate (JOIN_GAME or RECONNECT) within the auth timeout or be closed. A
  connection the server closes leaves the registry in the same step, so a pipelined join cannot pick
  it up, and a message arriving on it afterwards gets no answer.
* A participant's newest connection wins: the bound one is closed with 4002, which the client treats
  as terminal (two tabs would otherwise take the seat from each other forever), and a connection
  already bound is refused before anyone is replaced.
* A seat claim is judged, and its version raised, under the registry's lock with the bind
  (`claim.go`), so two claims never both take a seat. Which claim binds, which of one claim's
  connections wins, the 4002 close of a stale one and a claimless connection's rule are in
  `docs/architecture.md`, Seat claims.
* A reconnect never buys time: the wait, timers and bank of a replaced connection run on, and a take-back
  of a decision the seat left running keeps its deadline and bank. Only a decision that opened while the AI
  player held the seat is timed from the reconnect.
* A resync re-sends the same state on the bound connection and changes nothing: the snapshot, then
  the owed decision's opening with how long its timer has run.

## Waits, ids and refusals

* Every game action echoes the wait id stamped on the message that opened the participant's
  decision. The id advances only when a new wait, or a pause opening with it, opens a decision for
  that connected participant, or a reconnect takes back its AI player's turn; it survives
  replacements and reconnects.
* A wait is kept, sending no opening and re-timing nothing, only while its kind is unchanged and it
  awaits only seats that held their decision before the call: a partial call answer keeps the other
  callers', a kan's replacement draw opens a new one.
* A seat not awaited and an id not its latest get the same stale-action error and touch neither the
  engine nor a timer, so a guessed id reveals no hidden wait.
* A refusal is the session's policy: a rule judgment, or an action the engine does not await at that
  point, answers a game error and the decision, its id and its timer go on; structurally impossible
  input (not offered, a tile not held) closes that human with 1008 and seats an AI player.

## Timers, calls and pauses

* The engine's awaited seats drive the timers, never the events.
* A call settles once no seat still owed can change its outcome (`engine.Game.Outranked`). An
  outranked caller keeps its prompt, timer and bank charge and its answer is taken, so nothing it
  sees shows that a ron is still owed, and it learns the outcome with everyone. An outranked AI seat
  is never asked, and a kept wait keeps the request of an AI seat that still decides.
* An answer already in flight to a call that timed out or settled without the seat is an ordinary
  race, dropped with a debug line, never answered or logged as stale. The seat also gets
  `call_closed` when its prompt would otherwise stay up, the call still open or its outcome held.
* The claimer sees its own claim wait only while a ron is outstanding. That is a timing tell the game
  accepts: pace outranks hiding it.
* A timeout plays an offered win (`offeredWin`), else the seat's default action, as its own answer.
  Turns and calls draw from one bank after their free base time, and ending a wait charges every
  running decision, a call another seat resolved included. A round advance is never shorter than the
  base time, so a slow table gets a slow result screen.
* The server's clock starts before the client has the decision and an answer takes time to arrive, so both
  limits carry a network allowance (`timer.go`): the timeout fires that long after the base time and bank
  end, and a quick turn may take that much over its second. The allowances never go on the wire.
* The dealer's first turn of a hand gets `Timing.DealerFirstTurn` more (turbo only), to read the hand. It is spent before the bank,
  goes on the wire inside that turn's bank, and what is left of it never reaches the bank.
* A decision's second step (picking riichi's tile, or a call's shape) restarts the base time once per decision, with the
  bank left after the first step's overtime. The client only says that the step began: whether the decision has one is
  the engine's word. The wait id, the other seats' timers and the hold stay untouched, and the quick-turn refill and the
  logged answer time count the whole decision.
* A quick turn refills the bank up to `MaxBank`, a call never does, and only a connected player's own accepted answer counts:
  a timeout, a stand-in and a disconnect give nothing.
* The answer times logged at the end (`answertimes.go`) include the client's play switches, which answer at
  once and which the server cannot tell apart, so the median says more than the mean.
* Both pauses, the start confirm and the round advance, go on once every seat that owed its
  confirmation (its connected participants when the pause opened) confirmed, timed out or left; any
  other action in a pause is stale. A round end's pause waits its timeout once per result the client
  shows, so a double ron waits twice.

## The discard hold

* The consequences of a discard, of an added kan, and of a North set aside are held (`Config.DiscardHold`, nil
  for none). At once go out: the discard with the kan dora it reveals, the kan or the North with no dora, every
  furiten change whichever call answer brings it, and a call's prompt with its timer. The next draw,
  a call's outcome, a riichi deposit and the round's end wait until the hold and the call window have
  both ended.
* Every other play a seat may win on starts the hold. Without it the next draw would show at once when nobody can win and
  late when someone can, which tells the table that a win is owed, and the furiten the play brings would be shown ahead of it.
* A closed kan starts none: only thirteen orphans can win on it, too rare to make every closed kan wait for its draw.
* An accepted call response from a connected client (an automatic pass included) shortens the hold
  to its floor (`discardHoldFloor`) from the original discard, kan or North. A server AI decision, timeout,
  stale action or resync leaves the sampled deadline in place.
* The replay takes the whole call's records at once, so seat control records keep their place after
  them, but the engine is past what the clients saw, so nothing reads it for a client meanwhile: a
  game action is stale, an AI player is not asked, and a snapshot is the last update shown plus the
  events shown since (`engine.Follow`), with no decision. The next wait opens, and its timers start,
  only when the held events are shown, and no seat's bank pays for the hold.
* A leave or a reconnect while the game end is held hands no seat over and records no seat control
  (the returning seat's own snapshot alone shows it played by itself): the game ends completed at
  the hold's deadline, or at once when its last connected participant leaves.
* The hold's randomness is the process's, never the game seed's. `cmd/gameserver` holds discards
  even with one human at the table; local mode (`GAME_ENVIRONMENT=local`), the benchmarks
  and the fixtures hold none, but for a fixture scenario that asks for a hold.

## Hand order concealment

* What a seat sends must not show the table its hand order, which is the sorted deal with every draw
  appended.
* The session shows a call's furiten changes ahead of its other consequences, held or not, so their
  order never tells a seat whether its pass was the last answer.
* With `Config.Pick` (nil plays everything as named) it plays a pon, a chi and a closed kan with
  copies picked among those that look the same (`engine.Game.Disguised`), since a client names the
  first copies in hand order. It sets aside a North picked among those the seat may set aside now, so
  the table never learns whether it was the drawn one. After a seat's own chi or pon a timeout or an AI
  player's default discards a picked legal tile, never the last in hand order.
* A server-run bot's answer goes through `engine.Game.Disguised` with `Config.Pick` right before the engine takes it, as a
  participant's does, since the bot names the copies its decision listed in hand order.
* `cmd/gameserver` always picks at random, from the process, never the game seed; the fixtures and
  the benchmarks pick nothing.
* `Config.Pick` also picks each bot's character, once at the game's start, saved with the game: the roster carries it to the game start, the
  snapshots and the replay, and the bot's stickers are of it. With nothing picked a bot has none, which clients play
  as the default character.

## AI seats

* A seat with no connected participant is an AI player's, answered through the engine like a
  participant's answer. Who answers depends on whose seat it is (`agentFor`):
  * a server-run bot's: `Config.Bots`, at the level the game was created with. No participant ever holds it;
  * a participant's, while they are away: `standInAgent`, which declares an offered win, tsumo or ron, as the
    seat's timeout would, so the player keeps a hand it completed, and leaves the rest to `Config.Agent` (by default the
    decision's default, tsumogiri: it never calls or declares). The bots are never asked for it.
* A server-run bot has no user id, and its name, `ai-<level>-N` (`NameBots`), is a contract: the store reads the level
  from it to tell what opponents the players' stats count the game against (`backend/game/AGENTS.md`, Persistence and
  credentials). `bots.Defaults` fills the other seats in tests and tools.
* A test game (`GameSettings.TestPlay`; `docs/architecture.md`, Game server: a game's life) seats tsumogiri bots played by
  `bots.Defaults` whatever `Config.Bots` runs, so it needs no bot binary.
* Each bot seat has a `bots.Feed`, which `recordReplay` gives every engine call's events, once and in the engine's order,
  held or not.
* An answer is held for its seat's pace, counted from when the seat was asked (`delayOf`, `move_delay.go`). On a 3 s turn
  and on Turbo no move of an easy or medium bot but a pass is shorter than the client's discard flight
  (`DISCARD_LANDING_MS`), so none comes before the last discard lands.
* The wait is a timer of the game, never of the bot worker, which answers one request at a time.
* One agent, or one `Config.Bots`, serves every game and a dropped request's call may still run beside the next, so the
  agent is called concurrently. An answer to a dropped request is ignored.
* An agent error, no answer within the base turn time or an action the decision does not offer plays
  an offered win, else the default, as a participant's timeout does, with a warning; an agent panic, a
  refused offered answer or a refused default or timeout default is a server fault.
* A started unranked game with no server-run bot, or a test game, is abandoned when its last connected participant leaves, unless its end
  is already held (The discard hold) or, in a saved game, an outage took its players (Saving and restoring). While anyone stays connected it plays on.
* Any other started game, one with a server-run bot or a ranked one (`GameSettings.Ranked`), plays on to its recorded end with nobody connected too, so its only player may reload the
  page and leaving never voids its result. Its AI seats keep their pace, and a round end then opens no pause: the next round is
  dealt in the same step, once the round's end was shown.
* Every handover outside a held game end, either way, writes the replay's seat control record and sends seat_control to the
  connected participants ahead of the moves that follow.

## The end, the rows and the replay

* The end is claimed once, in a step, for every reason: it releases the game, its tickets and its
  connections from the registry at once, so the lobby's "playing" answer flips with it, and the
  game's goroutine then runs the finalizer (replay save, finish row, closes), each step its own
  panic boundary, so a fault in one still lets every connection close.
* `achievements_unlocked` goes out after the finish write, so after the game end, and may be lost: the lobby's
  achievements page has every unlock. `ranked_settled` does too, to each connected registered player of a ranked game,
  and nothing goes out when the write failed; `player_ranks` has the result.
* The finish row is built whole from the start row, never from engine or connection state at the
  end, so a seat that never connected keeps its name and `user_id`, and the first finish wins. The one
  exception is a ranked game's `stand_in`, why a person is away as the game ends (`standInsBySeat`). A game
  that never started, whose start row was refused, or that is a test game records none and saves no replay, so it never
  touches another game's row or replay file.
* The replay holds the engine's events only, each draw once and no opening or notice, plus the seat
  control records: a seat with no connection at the start is `absent` between the deal and the
  dealer's draw, a leave is `left` ahead of its AI player's moves, a take-back is a human return,
  and a replacement or an AI player seated from the start writes none.

## Saving and restoring

* The saved games are in a file of their own (`Config.LiveGames`), so a move never waits for the lobby's writes. The finish is
  committed to the main file first and the saved rows go after it, so `Manager.Restore` takes only a game whose row there has no
  end, and drops every other one's rows.
* With `Config.LiveGames` set (`GAME_SAVE_RUNNING_GAMES=on`), a playing game is saved: its start, then every accepted engine call and seat control in order,
  and nothing else. The aim is a table that goes on at about the same move, not an exact copy: after a wait every bank is whole again, and
  the first page back takes its seat, whichever held it before. Each step is committed in the game's goroutine before any client, bot or
  spectator learns of it, so a killed server takes back nothing they saw. A power cut may take back the last second, which is accepted: a move never waits
  for the disk. Test games are never saved.
* The engine is a pure function of the ruleset, the seed and its calls, so `Manager.Restore` reruns the steps, and only for a game of the same
  build. A step is saved as the engine took it, after `Disguised` chose the copies. A new engine call from the session
  must be saved too, or no game after it can be rebuilt.
* A rebuilt ranked game reads its ranks again (`readRankedStart`): they are still those of its start, since only its own finish can change them.
  With nobody back it plays on to its end and settles, unlike an unranked one without server-run bots.
* Restored wait ids start `waitIDsSkippedByRestore` above the number of saved steps, past any id a client saw.
* A failed save never stops a table: the game plays on unsaved, with one error line, and its saved rows go.
* A game that ended before its finish was recorded is not restored and ends as `error`: only a crash within the hold of a game's end does that.
* A clean stop (`KeepSavedGames`) stops the saved playing games in a step, before the sockets close, so no disconnect
  hands a seat over or abandons the game. One whose end is held is finished instead.
* A ranked game, or any without server-run bots, whose last player goes waits too, if the network took that player and another one within
  `outageSpread` (`waitOutOutage`). One lost phone is no outage: waiting for it would keep everyone who left on purpose from a new game. Lost is a missed ping, a blocked send or a socket that ended with no close. A close by the
  client is a leave. The lost players' seats are saved as their own again, and `Manager.reload` rebuilds the game from its saved rows, as a restore
  would, in place of the running one, which vanishes: one way back for a table, not two. So a game that is not saved is abandoned instead, or plays on if ranked, and one lost while
  the server stops (`m.closed`) is not put back but left for the next start.
* A game stands still in the return wait (`return_wait.go`): no timer, AI player, input, sticker, seat control or end. A
  returning player gets the snapshot with `KeyReturnWait`, the whole seconds left, and no decision.
* It waits only for the players who held their seats when the server went down, or whom the outage took, until all are
  connected at once or `Config.ReturnWait` after the wait's start. One who returns and leaves again meanwhile, even by closing
  the page, is still waited for, since a reload looks the same. The release hands over the seats that changed, starts the
  clocks and sends each seat a snapshot without the key, followed at once by its opening. With nobody connected at that
  moment, an unranked game with no server-run bot ends abandoned.

## Observer timeline

* A playing game keeps an observer timeline: the replay's records in their order, append-only, each
  batch stamped once with the `Clock` when it joins the timeline, as the time since the game's start. It reads
  `ReplayLog`'s encoded copy without secrets, whose bytes nothing writes to once they are appended: the game start
  and the deals are encoded there without the seed, the wall and its salt, so nothing an observer reads can hold any
  of them. A deal keeps its wall hash.
* `Manager.Observe` shows one spectator the entries as each gets older than the game's delay, off the game's
  goroutine. A creation's delay (`GameSettings.ObserveDelay`) of 0 shows the table live, every hand included, on
  purpose, while a `Config.ObserveDelay` of 0 means the default. The timeline outlives the game's release, so
  a spectator follows the game to its end. It lives in memory only.
* A restored or reloaded game is not observed any more: `registerRebuilt` takes its timeline off the registry, which ends every open view within a
  heartbeat. Its replay is whole.
* A ranked game is shown hand by hand: an entry, a sticker included, must also belong to a finished hand
  (`releasedLocked`), at any delay. Showing and the wake-up time both stop at that prefix: an open hand older than the
  delay would otherwise arm an already expired timer again and again. A hand counts as finished once its round end was
  followed, not while the discard hold keeps it, and the seal releases everything, an unfinished last hand included.
* A spectator is never ahead of the players: what the discard hold keeps from them joins the timeline only as
  the hold shows it, or with the game's end.
* Each value has one lock owner: the timeline's mutex guards its records and its seal, the Manager's
  guards the registry of timelines and their expiry, and neither is taken under the other.
* A round's end drops a bot's sticker still due (`bot_sticker.go`) only once that end is shown, since a sticker missing
  during the hold would tell the table that the round is over.
* A player's sticker is shown until the game's end is, a held end included: one dropped then would tell its sender that the
  game is over.
* Stickers are session messages only, never in `ReplayLog`: they reach spectators only as the
  timeline's own sticker entries, which keep their place among the records and are served apart from
  them as `stickers`.

## Logging

* Each step logs as its own subject: every line of a game carries `game_id`, and a line about a
  seated participant its `seat`. A line about a participant's connection (join, leave, reconnect, takeover, freeze) also
  carries `connection_id` and `player_name` (`participant.connLog`), which ties the server's socket lines, a ping
  unanswered or a disconnect, to the player. The messages the log gates match are named constants with fixed text and
  level.
* The player's return is one line, `player reconnected` to a seat with no connection or `connection taken over` with
  both connection ids (`logReturn`). `bin/run-bots-games.sh` and `bin/bad-network.sh` match both texts.
  `away_ms` is how long the seat had no connection.
* A dropped participant's line (`player left game`, or the takeover's) names why under `drop_reason` (`DropReason`):
  the server judges it, since only it sees the socket, and hands it to `Manager.Disconnect`. The same line says how long
  the dropped connection had been silent (`silent_ms`), the outage as the server saw it: a reload during one ends in a
  clean close, and `away_ms` then counts only from that. A backlog that arrives as the link comes back does not end the
  silence for the first seconds. A client pings every 2 s; a bot sends none, so its silence is only as fine as its moves
  and the server's own 20 s ping.
* `client froze` is the authority on how long an outage lasted for the player, sleep and time out of view left out;
  `away_ms` and `silent_ms` are the server's side of it. It is told by a later message, often on a later connection, so
  its line says when it began: `began_at` (UTC) and `on_earlier_connection` are estimates, counted back from the
  message's arrival, and up to a ping's 2 s after the link broke. `told_late` marks one told over 5 s after its end. A
  game that ends during a stall leaves no report, nor does a page reloaded in one.
* A freeze is logged from its game's goroutine like any line of a participant: the start gives the participant its seat
  and logger while its connection may already be reporting.
* Concealed hand tiles are logged at DEBUG only, and game tickets never at INFO or above.
