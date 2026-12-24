# `internal/wire` test data

- `live-protocol-golden.json`, `replay-format-golden.json`: the wire goldens, owned by
  `golden_test.go`. Each frame or record set is a payload in JSON (keys in wire order, a float
  written with its decimal point, a replay seed in hex) and the bytes it encodes to. Edit a payload,
  then run `go test ./internal/wire -update` to rewrite the bytes and the named keys, and review the
  diff. The frames derive from the Python game server's golden, whose bytes every shared frame keeps;
  only the snapshot differs, its double ron now a ron of two wins. `sanma_game_started` and
  `sanma_snapshot` are what `internal/messaging` shaped for a seeded three-player game. The replay golden adds the
  record shapes the Python one lacked: a pao assigned, a ron holding its win under `WINNERS`, an
  abort showing a hand, an exhaustive draw paying a nagashi mangan. The live golden also carries
  the character catalogue (`characters`), rewritten by `-update` from `character.go`. The game client's codec and
  replay reader tests import both goldens, and the lobby's model test reads the catalogue.
- `python-live-protocol-golden.json`, `python-replay-format-golden.json`: the Python game server's
  goldens, frozen as it left them. `golden_test.go` encodes every frame and record they share with the
  current shapes to the same bytes, past the replay version, and the fuzz tests seed from them; never
  rewrite them.
- `legacy/`: replays of replay version `0.4-dev`, the old-format inputs of the Tenhou export, the
  client's replay reader and the one-off migration. 25 are the game client's fixtures, copied as they
  were; `double_yakuman.msgpack` (a dealer's 13-sided kokushi tsumo, scored as a double yakuman, that
  ends the game) and `calls_red_fives.msgpack` (a chi taking a red 5p and a pon holding a red 5m, then a
  ron) were played once through the Python game server's staged fixture games for the migration's tests.
- `legacy-0.5/`: two replays of replay version `0.5-dev`, as the migration of their `legacy/` namesakes left them
  then: seat controls in `ai_replacements.msgpack`, a pao in `pao.msgpack`. Rewritten, each must match its namesake
  in `rewritten/`.
- `legacy-0.6/`: three replays of replay version `0.6-dev`, whose deals hold no wall: `full_game.msgpack` (four
  players, dealt from its seed) and `riichi.msgpack` (staged on a fixed wall) as the game client's fixtures were
  then, and `sanma_game.msgpack`, a whole three-player game dealt from its seed, with Norths set aside.
- `rewritten/`: what rewriting each legacy replay into the current version must produce, byte for
  byte, written by `internal/migrate`'s tests (`go test ./internal/migrate -update`; review the diff).
  `rewritten/chankan_added.msgpack` came first, and the full migration reproduces it unchanged. Its
  facts come from the Python game server's Tenhou export and the game client's viewer of
  `legacy/chankan_added.msgpack`: seat 1 raises its pon of 6p (tiles 56, 57, 58, called 58 from seat 0)
  to an added kan with tile 59; seat 2 robs it, a ron of 6 han 30 fu, haneman, 12000 from seat 1. The
  rewrite records that kan as a meld event ahead of the round end, as the engine now announces a kan
  before the chankan decision, and the round end as a ron holding its one win under `WINNERS`; it keeps
  every other record, and the rules envelope of profile 1, the rules the game was played under. The
  game client's replay reader reads every rewrite whole.
