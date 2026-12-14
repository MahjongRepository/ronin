package stats

import (
	"os"
	"testing"

	"github.com/google/go-cmp/cmp"

	"github.com/MahjongRepository/ronin/backend/game_v2/internal/store"
	"github.com/MahjongRepository/ronin/backend/game_v2/internal/wire"
)

const rewrittenDir = "../wire/testdata/rewritten/"

func roundFixture(t *testing.T, name string) []wire.Map {
	t.Helper()
	content, err := os.ReadFile(rewrittenDir + name + ".msgpack")
	if err != nil {
		t.Fatalf("ReadFile(%s) error = %v", name, err)
	}

	records, err := wire.DecodeReplay(content)
	if err != nil {
		t.Fatalf("DecodeReplay(%s) error = %v", name, err)
	}

	return records[1:]
}

func event(code wire.EventType, fields ...wire.Field) wire.Map {
	return append(wire.Map{{Key: wire.KeyEventType, Value: wire.Int(code)}}, fields...)
}

func standing(seat, place, score, finalScore int) wire.Map {
	m := wire.Map{{Key: wire.KeySeat, Value: wire.Int(seat)}}
	if place > 0 {
		m = append(m, wire.Field{Key: wire.KeyPlace, Value: wire.Int(place)})
	}

	return append(m,
		wire.Field{Key: wire.KeyScore, Value: wire.Int(score)},
		wire.Field{Key: wire.KeyFinalScore, Value: wire.Int(finalScore)})
}

func gameEnd(cause string, standings ...wire.Map) wire.Map {
	list := make(wire.Array, 0, len(standings))
	for _, s := range standings {
		list = append(list, s)
	}

	return event(wire.EventGameEnd,
		wire.Field{Key: wire.KeyStandings, Value: list},
		wire.Field{Key: wire.KeyEndCause, Value: wire.Str(cause)})
}

func fold(t *testing.T, records []wire.Map) Game {
	t.Helper()
	game, err := Fold(records)
	if err != nil {
		t.Fatalf("Fold() error = %v", err)
	}

	return game
}

func TestFold_WhenTwoWinnersRonOneDiscard_ShouldCountOneDealInAndEachWin(t *testing.T) {
	records := append(roundFixture(t, "double_ron"), gameEnd("length",
		standing(1, 1, 340, 440), standing(2, 1, 340, 440), standing(3, 3, 340, -140), standing(0, 4, -20, -740)))

	game := fold(t, records)

	want := [seatCount]store.PlayerStats{
		{Places: [4]int{0, 0, 0, 1}, FinalScoreTenths: -740, Negative: 1, Rounds: 1, DealIns: 1},
		{
			Places: [4]int{1, 0, 0, 0}, FinalScoreTenths: 440, Rounds: 1, WinsRiichi: 1, Riichi: 1,
			WinPoints: 12000, WinTurns: 2, Yaku: map[int]int{3: 1, 8: 1, 12: 1, 27: 1},
		},
		{
			Places: [4]int{1, 0, 0, 0}, FinalScoreTenths: 440, Rounds: 1, WinsRiichi: 1, Riichi: 1,
			WinPoints: 7700, WinTurns: 2, Yaku: map[int]int{3: 1, 8: 1, 12: 1},
		},
		{Places: [4]int{0, 0, 1, 0}, FinalScoreTenths: -140, Rounds: 1},
	}
	if game.GameID != "double-ron" {
		t.Errorf("GameID = %q, want %q", game.GameID, "double-ron")
	}
	if diff := cmp.Diff(want, game.Seats); diff != "" {
		t.Errorf("Seats mismatch (-want +got):\n%s", diff)
	}
}

func TestFold_WhenWinsFollowRiichiCallsAndAClosedKan_ShouldClassifyRiichiOpenAndDama(t *testing.T) {
	records := roundFixture(t, "ron_riichi_discard")
	records = append(records, roundFixture(t, "calls_red_fives")[1:]...)
	records = append(records, roundFixture(t, "kans")[1:]...)
	records = append(records, gameEnd("length",
		standing(3, 1, 466, 666), standing(1, 2, 290, 90), standing(0, 3, 150, -250), standing(2, 4, 94, -506)))

	game := fold(t, records)

	want := [seatCount]store.PlayerStats{
		{Places: [4]int{0, 0, 1, 0}, FinalScoreTenths: -250, Rounds: 3, DealIns: 1, MaxDealerRepeats: 2},
		{
			Places: [4]int{0, 1, 0, 0}, FinalScoreTenths: 90, Rounds: 3, WinsRiichi: 1, Riichi: 1, Called: 2,
			WinPoints: 12000, WinTurns: 2, Yaku: map[int]int{3: 1, 8: 1, 12: 1, 27: 1},
		},
		{Places: [4]int{0, 0, 0, 1}, FinalScoreTenths: -506, Rounds: 3, DealIns: 1, Called: 1},
		{
			Places: [4]int{1, 0, 0, 0}, FinalScoreTenths: 666, Rounds: 3, WinsOpen: 1, WinsDama: 1, Tsumo: 1,
			Called: 1, WinPoints: 26000, WinTurns: 5, Yaku: map[int]int{0: 1, 5: 1, 13: 1},
		},
	}
	if diff := cmp.Diff(want, game.Seats); diff != "" {
		t.Errorf("Seats mismatch (-want +got):\n%s", diff)
	}
}

func TestFold_WhenTheDealerRepeats_ShouldKeepEachSeatsLongestRun(t *testing.T) {
	records := []wire.Map{event(wire.EventGameStarted, wire.Field{Key: wire.KeyGameID, Value: wire.Str("built")})}
	for _, dealer := range []int{0, 0, 0, 1, 1} {
		records = append(records, event(wire.EventRoundStarted, wire.Field{Key: wire.KeyDealer, Value: wire.Int(dealer)}))
	}

	records = append(records, gameEnd("tobi",
		standing(2, 0, 450, 650), standing(0, 0, 340, 140), standing(3, 0, 230, -170), standing(1, 0, -20, -620)))

	game := fold(t, records)

	want := [seatCount]store.PlayerStats{
		{Places: [4]int{0, 1, 0, 0}, FinalScoreTenths: 140, Rounds: 5, MaxDealerRepeats: 2},
		{Places: [4]int{0, 0, 0, 1}, FinalScoreTenths: -620, Negative: 1, Tobi: 1, Rounds: 5, MaxDealerRepeats: 1},
		{Places: [4]int{1, 0, 0, 0}, FinalScoreTenths: 650, Rounds: 5},
		{Places: [4]int{0, 0, 1, 0}, FinalScoreTenths: -170, Rounds: 5},
	}
	if diff := cmp.Diff(want, game.Seats); diff != "" {
		t.Errorf("Seats mismatch (-want +got):\n%s", diff)
	}
}
