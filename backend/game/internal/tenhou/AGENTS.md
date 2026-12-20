# Tenhou export

`internal/tenhou` writes a stored replay in two Tenhou formats for the lobby's downloads: the
tenhou.net mjlog XML (`Convert`) and the tenhou.net/6 JSON log AI review tools read (`ConvertJSON`).
It owns the Tenhou ids and names: each yaku's, the dora counts' and the limit codes.

* It reads the records alone and never runs the engine, so a replay of any rules profile converts,
  a rewritten `0.4-dev` one included (`legacy_test.go`).
* Every seat moves to Tenhou's as it is read: Tenhou seats its first dealer at 0, so its seat order is
  the dealer order and each INIT's round counter counts the dealer rotations.
* A ron writes one AGARI per win, each from the scores the win before it left, as Tenhou does: the
  riichi sticks each win collected on its own `ba`, the honba on every win's, a winner's melds newest first.
* Only a four-player game has an export: a game start that carries a `GAME_MODE` fails both writers with
  `ErrThreePlayer` before any other record is converted, so a game that never finished answers the same. This holds for
  an intact replay: a damaged one fails to decode first and is an error of any mode.
* A replay with no game end has no log, and a record the log cannot be written from fails the export;
  neither ever answers a partial log. Both writers share only these input checks and the seat mapping.
* The JSON writer walks the records on its own, beside the XML one, and tracks no hands: our own server
  writes the replays, and only the XML's shown hands need them. It takes each win's deltas from that
  win's record, and its point strings from the recorded hand (limit, fu, han, points), never recomputing
  them from the yaku. A kakan's call string is rebuilt from its record alone, and an open kan's `0`
  placeholder stays in the discard row unless it would be the row's last entry.
* `internal/tenhou/tenhoulog` settles Tenhou's own rounds through the engine's facade, so the engine
  holds no Tenhou format. Its corpus check runs only by hand (`backend/game/AGENTS.md`, Tests).
