# Game protocol (client side)

The client mirror of the Go game server's wire protocol (`backend/game/AGENTS.md`, The wire and Messaging). The
server, this client, the golden and outside consumers such as the bots read the same bytes, so a protocol change
lands in all of them together. Key ids are only ever added, never renumbered or reused (the rule and its reasons are
in that file).

- `encodeWireMessage` and `decodeWireMessage` own the live boundary, `parseServerMessage` is the one inbound entry,
  `parseReplayLine` the replay file's and `decodeObserveAnswer` the observe stream's. Wire ids stop there: parsed
  models, handlers and UI keep readable field names.
- The golden `backend/game/internal/wire/testdata/live-protocol-golden.json` pins the live contract for both
  languages: a Go test owns and rewrites it, and `tests/shared/protocol/wire-codec.test.ts` holds `WIRE_KEY` and the
  codec to it.
- What a newer server may add is skipped, what the table or the turn depends on fails:
  - A key this client does not know is skipped with all it holds, and so is a session message of an unknown type
    (`unknown_session`).
  - A game event of an unknown type fails, a loss of step, because the table would be wrong without it.
  - An offer parses only as an action or call the client knows, in the server's shape. An unknown one fails its
    whole message, because dropping it would show a turn offering less than the server's.
  - A malformed, duplicate or replay-only key fails decoding before the message reaches its consumer.
- A schema requires what its consumer needs and does not default it: a defaulted field lets the table drift silently,
  while a failed parse forces a resync. The reconnect snapshot follows the same rule, so a partial one fails.
- A parser knows no table, so a list or score map of every seat parses for the seats of any game mode, 0 to 2 or 0 to 3.
  Only the game start and the snapshot name their mode (`WIRE_KEY.GAME_MODE`, absent for four players) and are held to its
  seats; the table checks every later event. `shared/game-mode`'s `gameModeOf` and `gameModeOfStoredType` are the only
  places a wire value or a stored game type becomes a mode, the mode's descriptor alone names its stored types, and an
  unknown wire value fails the parse.
- Turn order is the mode's (`seatDistance`), while the packed values (`decoders/`) count four seats in every mode.
- Live and recorded parsing stay distinct. A field the live socket stamps for its recipient is required live and
  null in a replay; a new one joins `liveStamps` (`schemas/message.ts`). A replay's aka-dora flag is read from its
  recorded game start, which the live parse does not carry. A game's rules parse to `ruleChanges`, what its table
  changed in Ronin's own, from the overrides of a replay's compact rules reference or a live message's `RULE_CHANGES`;
  it is null under a profile that is not one of the live games' own, and what a profile's rules are is never duplicated here.
- A ranked game's options (`GameOptions.ranked`, null in any other game) carry the seats' ranks, the viewer's points and
  the outcome of every place, and `ranked_settled` the rank and points before and after with what the next rank needs
  (absent at 7 dan), all as the server computed them. The client never works out an outcome. It subtracts points only
  within one rank, to show a place's change: points of two ranks are not comparable.
- Live draws and draw notices carry no wall count: the table derives it between round starts and reconnect
  snapshots, which carry it. Recorded draws require their count and parse with their own `source`, so the table does
  not invent replay data.
- A live wait id belongs to the recipient alone: it increases for that participant's new decisions, round confirms
  included, and repeats on a resend. A snapshot carries the latest id even when nothing is owed, and other seats'
  waits do not advance it, so ids cannot be compared across seats or read as the engine's global progress.
