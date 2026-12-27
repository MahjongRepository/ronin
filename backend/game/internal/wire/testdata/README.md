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
- `rewritten/`: replays played as replay version `0.4-dev` and rewritten into the current one by a migration since
  removed. Production stores replays like these, so both readers must keep reading them. A release that bumps the
  version runs its own migration over them too; otherwise they are never edited. 25 come from the game client's fixtures of that time; `double_yakuman.msgpack` (a dealer's
  13-sided kokushi tsumo, scored as a double yakuman, that ends the game) and `calls_red_fives.msgpack` (a chi taking
  a red 5p and a pon holding a red 5m, then a ron) were played through the Python game server's staged games.
  In `chankan_added.msgpack` seat 1 raises its pon of 6p (tiles 56, 57, 58, called 58 from seat 0)
  to an added kan with tile 59; seat 2 robs it, a ron of 6 han 30 fu, haneman, 12000 from seat 1. Its
  facts come from the Python game server's Tenhou export.
