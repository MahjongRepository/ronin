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
			ScoreChanges: [tile.SeatCount]int{-1500, 1500, -1500, 1500},
		},
		RiichiSeats: []tile.Seat{seat(t, 1)},
	}}}

	m, err := messaging.ReconnectionPayload(record, testRoster(), [tile.SeatCount]play.Option[wire.SeatControlReason]{})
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
