# Replay storage format

This file is the one description of the stored replay format, how it is served, its rules profiles and
its limits. The Go game server writes it (`backend/game/internal/wire`, `backend/internal/replayfile`) and the
game client reads it (`frontend/game_v2/src/entities/table/model/replay-codec.ts` and `replay-file.ts`).

## Versioning

The storage version is `wire.ReplayVersion`, `0.7-dev`, mirrored by the client's `REPLAY_VERSION`. Both
readers reject any other version. A format change bumps the version and ships with a `backend/game/cmd/migrate` step
that rewrites the stored replays: that is the normal path, and no reader carries a compatibility branch
for an older version. Keys, event codes and result codes are never renumbered or reused, and a `-dev`
version takes an additive change without a bump: both rules are in `backend/game/AGENTS.md`, The wire.

The storage version, RNG version and rules-profile ID have separate meanings; changing storage does not
change the RNG stream or engine outcomes.

## Envelope and serving

A replay is a sequence of independent MessagePack maps with no outer array, compressed together with
gzip and no modification time. The first record is the version map. The remaining records are
the gameplay events and seat-control annotations in their recorded order.

Stored files use `.msgpack.gz`, atomic replacement and owner-only file and directory permissions. HTTP
serves `application/msgpack` with `Content-Encoding: gzip`, so the browser receives the decompressed
record stream. The client's URL carries the version (`?v=<version>`) so a browser's cached copy of an
older version is never read as the current one.

A live game's observer stream (`/ws/{game_id}/observe`; `docs/architecture.md`, Observing, describes its
transport) carries the same records in the same encoding, except that its game start holds no `SEED` and its
deals no `WALL` or `WALL_SALT`: the seed derives every wall, and a wall names every tile to come. A deal keeps
its `WALL_HASH`, which the players see too. The version map comes only ahead of the
records of the first message that holds any on a socket opened from the start (`from=0`); an empty message
and every message of a socket opened from a later cursor carry none, so the messages' records joined in
order read as a replay without its seed, walls and salts.

## Keys and values

`backend/game/internal/wire` declares the key IDs shared with the live protocol, the replay key set
(`replayKeys`) and the replay schema (`replay_schema.go`): the fields each record and result type requires
and each field's type, checked on encode and decode alike. The TypeScript decoder uses the same
assignments, pinned together by `backend/game/internal/wire/testdata/replay-format-golden.json`.

* Map keys are integer key IDs, and an unknown one is an error. The exceptions keep string keys:
  everything inside `GAME_SETTINGS`, and the seat keys of the score maps (`SCORES`, `SCORE_CHANGES`).
* Every list is a MessagePack array.
* The sole binary value is `SEED`, exactly 96 bytes; the browser's read boundary restores its hexadecimal
  string.

## Record shapes the schema does not explain

* A ron is result type 1 holding one to three wins under `WINNERS`, each with its hand, payments and pao.
  Result types 2 and 5 are retired.
* A nagashi mangan is an exhaustive draw naming `QUALIFYING_SEATS` and `QUALIFYING_RIVERS`.
* An abortive draw may name the hands it shows under `SHOWN_HANDS` (the kyuushu declarer's, every hand at
  four riichi, the triple ron's callers').
* A kan's meld event comes before the chankan decision, so a robbed kan is the meld event ahead of the
  ron that robs it, and no round end names `ROBBED_KAN`.
* `PAO_ASSIGNED` (event 14) follows the call that makes a seat liable.
* A nuki (event 15, sanma only) names the `SEAT` and the `TILE_ID` of the North it sets aside. It comes before the ron
  decision, as a kan does: a robbed nuki is this event ahead of the ron's round end, with no replacement draw between them. With
  four kans by two seats on the table the round end is the abortive draw, again with no draw.
* Yaku id 123 in a hand's `YAKU` is the North dora, one han per North set aside. The han an indicator adds to those Norths
  are counted under the dora (120) and ura dora (122).
* A standing's `FINAL_SCORE` is the uma/oka-adjusted result in whole tenths of a point, unrounded.
* A standing's `PLACE` counts from 1, and tied seats share it under a ruleset that splits ties. It is
  optional: without it the standings rank by their order.
* A game start's player may carry its `CHARACTER`, the integer id of its character in the game server's
  catalogue (`backend/internal/character`). It is optional: without it readers play the default character.
* A sanma (three-player) replay names only the seats that play, 0 to 2: its player lists, score maps and
  standings hold three entries, and no seat list, packed move or packed meld names seat 3. The replay loader
  refuses a record that does.

## The wall of a deal

A deal (event 9) may hold three keys beside its required ones (`docs/rng.md`, The wall hash):

* `WALL`: the whole wall before the deal as tile ids in wall order, 136 for four players, 108 for sanma. The wall
  code the hash is made from is written from these ids.
* `WALL_SALT`: the salt, 32 lowercase hexadecimal characters.
* `WALL_HASH`: the SHA-256 of the wall code and the salt, 64 lowercase hexadecimal characters. The players saw it at
  the deal, except in a game played before `0.7-dev`: the migration calculated that one afterwards.

A stored deal holds all three keys, or none of them when it is a migrated deal whose wall is not the one its seed
gives. Both readers refuse any other mix.

## Rules profile and viewing fields

`GAME_SETTINGS` contains an integer profile `id` and an `overrides` map. Each engine ruleset has
its own profile ID, and the Go server records the game's: `{"id": 5, "overrides": {}}` for a
live four-player hanchan and `{"id": 6, "overrides": {}}` for a live sanma one, 8 and 9 for their tonpusen. Profile 1 marks a replay
rewritten from `0.4-dev`: it keeps the rules it was played under, which no current ruleset reproduces, so it
stays readable but the replay loader and `backend/game/cmd/verify` refuse it. The Go reader accepts a
ruleset's ID and profile 1 only; the browser reads whether the profile is Ronin's own (5, 6, 8 or 9), so a new live
profile joins its list (`STANDARD_RULES_PROFILES`), and the overrides, to name the rules in the wall panel.

`overrides` holds the rules a table changed (`docs/game-rules.md`, Table rules), and is empty when it changed none. Only
profiles 5 and 8 take any. A rule is recorded only under its other value, so both readers refuse an unknown rule and any
other value, the profile's own included (the browser takes any positive starting score):

| Rule | Value |
|---|---|
| `starting_score` | `10000` to `100000` in whole hundreds, but `25000` (points, not wire score units) |
| `uma` | `"30/10"` |
| `oka`, `tobi`, `agariyame`, `extra_round`, `double_yakuman` | `false` |
| `split_ties`, `triple_ron_draw` | `true` |

The game-start record independently carries the viewing fields `GAME_TYPE` (game length),
`RIICHI_STICK_VALUE` (in wire score units) and `HAS_AKADORA` (boolean red-five setting). Playback uses
recorded events and these fields; it needs neither the profile nor a running rules engine. The Tenhou
export takes its game type from `GAME_TYPE` and `HAS_AKADORA`.

`GAME_MODE` in the game start names the mode: `1` is sanma. Its absence means a four-player game, which never
writes it. It is apart from `GAME_TYPE`, which names the game's length. `GAME_TYPE` is `0` for a
hanchan and `1` for a tonpusen. The replay loader refuses a type or a mode that is not the recorded rules profile's.

| Profile | Ruleset |
|---|---|
| 2 | Tenhou, four players: also the live four-player games recorded before the Ronin rulesets, except those of profile 1 |
| 3 | RRC, four players |
| 4 | Tenhou, three players: also the live sanma games recorded before the Ronin rulesets |
| 5 | Ronin, four players |
| 6 | Ronin, three players |
| 7 | RRC, three players |
| 8 | Ronin, four players, tonpusen |
| 9 | Ronin, three players, tonpusen |

## Migration

`backend/game/cmd/migrate` rewrites every stored replay of `0.4-dev`, `0.5-dev` or `0.6-dev` into the current
version, and converts the `played_games` final scores in the database from whole points to tenths.
A replay it cannot carry over whole is left as it was and reported, and the run then exits non-zero.

* A replay of any of these versions gets each deal's `WALL`, dealt again from its seed, mode, round
  number and dealer, with the `WALL_SALT` and `WALL_HASH` the server would have recorded. A deal whose
  recorded hands or first dora indicator differ from the seed's, as in a game staged on fixed walls,
  gets none of the three. The run reports how many rounds it left without one, a dry run too.
* A `0.5-dev` replay has `SEAT_CONTROL_REASON` and `PAYS_HONBA` moved to their own keys, under the
  profile it names.
* A `0.4-dev` replay takes profile 1 and keeps the game as it was scored: the whole-point `FINAL_SCORE`
  times ten, no `SHOWN_HANDS` on an abort, a robbed kan's meld (a pon raised by the robbed tile, or the
  four copies of a robbed closed kan) right after the declarer's last record, and `PAO_ASSIGNED` after
  the pon or open kan that completed a seat's third dragon or fourth wind from another seat's discard,
  checked against each win's pao seat.

The old-format inputs and the expected rewrites are in `backend/game/internal/wire/testdata/`
(its `README.md`).

## Damage, unfinished games and limits

A complete record is validated before being returned. A decode error identifies the record number and
the byte offset after the last complete record. A truncated trailing MessagePack record is damaged
input, not an intentionally unfinished game: the browser keeps the valid event prefix and displays the
damage. A clean stream without a game-end event is an unfinished replay. Gzip corruption is a separate
transport or decompression failure.

Both readers limit decompressed input to 16 MiB, strings and arrays to 4096, maps to 128 entries and
binary values to the seed's 96 bytes. The Go store refuses to read a stored file over 1 MiB compressed.
Fixture regeneration (`make generate-fixtures`) and its drift check use this same encoding.
