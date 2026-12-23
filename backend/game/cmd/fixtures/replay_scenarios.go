package main

import (
	"fmt"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
	"github.com/MahjongRepository/ronin/backend/game/internal/wire"
)

func replayFixtures() []replayFixture {
	return []replayFixture{
		{"riichi.msgpack", riichiFixture},
		{"kans.msgpack", kansFixture},
		{"full_game.msgpack", fullGameFixture},
		{"truncated_mid_round.msgpack", truncatedMidRound},
		{"truncated_after_round.msgpack", truncatedAfterRound},
		{"ron_riichi_discard.msgpack", ronRiichiDiscard},
		{"double_ron.msgpack", doubleRonFixture},
		{"chankan_added.msgpack", chankanAdded},
		{"chankan_ai_replacement.msgpack", chankanAIReplacement},
		{"chankan_closed_kokushi.msgpack", chankanClosedKokushi},
		{"triple_ron.msgpack", tripleRonFixture},
		{"triple_ron_abort.msgpack", tripleRonAbort},
		{"pao.msgpack", paoFixture},
		{"kazoe.msgpack", kazoeFixture},
		{"exhaustive_tenpai.msgpack", exhaustiveTenpai},
		{"leftover_riichi.msgpack", leftoverRiichi},
		{"nagashi.msgpack", nagashiFixture},
		{"kyuushu.msgpack", kyuushuFixture},
		{"four_winds_riichi.msgpack", fourWindsRiichi},
		{"four_riichi.msgpack", fourRiichi},
		{"four_kans.msgpack", fourKans},
		{"ai_replacements.msgpack", aiReplacements},
		{"riichi_ai_replacement.msgpack", riichiAIReplacement},
		{"ai_dealer_absent.msgpack", aiDealerAbsent},
		{"eager_game.msgpack", eagerGame},
		{"double_ron_on_honba.msgpack", doubleRonOnHonba},
	}
}

type stagedReplay struct {
	id      string
	ruleset play.Ruleset
	wall    stagedWall
	seating seating
	start   play.Option[play.StartPosition]
}

func staged(id string, wall stagedWall) stagedReplay {
	return stagedReplay{id: id, wall: wall, seating: atTheTable()}
}

func playStaged(s *staging, r stagedReplay, want outcome, script func(g *stagedGame)) (recording, error) {
	if s.err != nil {
		return recording{}, fmt.Errorf("%s: %w", r.id, s.err)
	}

	dealers := fillerDealers{}
	for range maxDealerPasses {
		g := openStagedGame(r, dealers)
		script(g)
		played, err := g.replay(want)
		if s.err != nil {
			return recording{}, fmt.Errorf("%s: %w", r.id, s.err)
		}

		if fillersMatch([]stagedWall{r.wall}, r.start, dealers, g.dealt) {
			return played, err
		}

		dealers = g.dealt
	}

	return recording{}, fmt.Errorf("%s: the seed's later rounds found no dealers in %d passes", r.id, maxDealerPasses)
}

func field(k wire.Key, v wire.Value) wire.Field {
	return wire.Field{Key: k, Value: v}
}

func n(i int) wire.Int {
	return wire.Int(i)
}

func tileValues(ids ...tile.TileID) wire.Array {
	values := make(wire.Array, 0, len(ids))
	for _, id := range ids {
		values = append(values, n(id.Index()))
	}

	return values
}

func ints(values ...int) wire.Array {
	array := make(wire.Array, 0, len(values))
	for _, v := range values {
		array = append(array, n(v))
	}

	return array
}

func result(code wire.ResultType, fields ...wire.Field) wire.Map {
	return append(wire.Map{field(wire.KeyResultType, n(int(code)))}, fields...)
}

func ronResult(loser int, winners ...wire.Map) wire.Map {
	array := make(wire.Array, 0, len(winners))
	for _, w := range winners {
		array = append(array, w)
	}

	return result(wire.ResultRon, field(wire.KeyLoserSeat, n(loser)), field(wire.KeyWinners, array))
}

func win(winner int, fields ...wire.Field) wire.Map {
	return append(wire.Map{field(wire.KeyWinnerSeat, n(winner))}, fields...)
}

func aborted(reason wire.AbortReason, fields ...wire.Field) wire.Map {
	return result(wire.ResultAbortiveDraw, append([]wire.Field{field(wire.KeyAbortiveReason, wire.Str(reason))}, fields...)...)
}

func endsAt(roundEnd wire.Map) outcome {
	return outcome{roundEnd: roundEnd}
}
