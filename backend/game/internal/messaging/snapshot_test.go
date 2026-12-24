package messaging_test

import (
	"testing"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
	"github.com/MahjongRepository/ronin/backend/game/internal/messaging"
	"github.com/MahjongRepository/ronin/backend/game/internal/wire"
)

func TestReconnectionPayload_WhenARoundEndedBefore_ShouldListItsRiichiAndTenpaiSeatsAndSignedScoreChanges(t *testing.T) {
	record := play.SeatRecord{History: []play.FinishedRound{{
		Result: play.ExhaustiveDraw{
			Tenpai:       []play.ShownHand{{Seat: seat(t, 1)}, {Seat: seat(t, 3)}},
			ScoreChanges: [tile.MaxSeats]int{-1500, 1500, -1500, 1500},
		},
		RiichiSeats: []tile.Seat{seat(t, 1)},
	}}}

	m, err := messaging.ReconnectionPayload(record, testRoster(), [tile.MaxSeats]play.Option[wire.SeatControlReason]{}, play.Option[string]{})
	if err != nil {
		t.Fatalf("ReconnectionPayload error = %v", err)
	}

	history := field(t, m, wire.KeyRoundHistory).(wire.Array)
	entry := history[0].(wire.Map)
	for _, c := range []struct {
		key  wire.Key
		want wire.Value
	}{
		{wire.KeyRiichiSeats, intArray(1)},
		{wire.KeyTenpaiSeats, intArray(1, 3)},
		{wire.KeyScoreChanges, scores(-15, 15, -15, 15)},
	} {
		assertMap(t, c.key.String(), wire.Map{{Key: c.key, Value: field(t, entry, c.key)}}, wire.Map{{Key: c.key, Value: c.want}})
	}
}

func TestReconnectionPayload_WhenTheGameIsSanma_ShouldNameItsModeAndOnlyTheSeatsThatPlay(t *testing.T) {
	draw := play.ExhaustiveDraw{
		Tenpai:       []play.ShownHand{{Seat: seat(t, 1)}},
		ScoreChanges: [tile.MaxSeats]int{-1000, 2000, -1000},
	}
	record := play.SeatRecord{Ruleset: play.RulesetRonin3P, Result: draw, History: []play.FinishedRound{{Result: draw}}}
	record.Players[1].Norths = ids(t, 121, 120)

	m, err := messaging.ReconnectionPayload(record, testRoster(), [tile.MaxSeats]play.Option[wire.SeatControlReason]{}, play.Option[string]{})
	if err != nil {
		t.Fatalf("ReconnectionPayload error = %v", err)
	}

	result := field(t, m, wire.KeyRoundResult).(wire.Map)
	entry := field(t, m, wire.KeyRoundHistory).(wire.Array)[0].(wire.Map)
	assertMap(t, "mode, noten seats and score changes", wire.Map{
		{Key: wire.KeyGameMode, Value: field(t, m, wire.KeyGameMode)},
		{Key: wire.KeyNotenSeats, Value: field(t, result, wire.KeyNotenSeats)},
		{Key: wire.KeyScoreChanges, Value: field(t, entry, wire.KeyScoreChanges)},
	}, wire.Map{
		{Key: wire.KeyGameMode, Value: wire.Int(1)},
		{Key: wire.KeyNotenSeats, Value: intArray(0, 2)},
		{Key: wire.KeyScoreChanges, Value: scores(-10, 20, -10)},
	})

	for _, k := range []wire.Key{wire.KeyPlayers, wire.KeyPlayerStates} {
		if seats := field(t, m, k).(wire.Array); len(seats) != 3 {
			t.Errorf("%v holds %d seats, want 3: %v", k, len(seats), seats)
		}
	}

	for s, state := range field(t, m, wire.KeyPlayerStates).(wire.Array) {
		norths, hasNorths := state.(wire.Map).Get(wire.KeyNukiTiles)
		if wantsNorths := s == 1; hasNorths != wantsNorths {
			t.Errorf("seat %d names Norths set aside = %t, want %t", s, hasNorths, wantsNorths)
		}

		if hasNorths {
			assertMap(t, "Norths set aside", wire.Map{{Key: wire.KeyNukiTiles, Value: norths}},
				wire.Map{{Key: wire.KeyNukiTiles, Value: intArray(121, 120)}})
		}
	}
}
