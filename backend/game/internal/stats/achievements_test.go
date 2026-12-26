package stats

import (
	"testing"

	"github.com/google/go-cmp/cmp"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
	"github.com/MahjongRepository/ronin/backend/game/internal/wire"
	"github.com/MahjongRepository/ronin/backend/internal/achievements"
)

type seatFacts struct {
	Place  int
	Sanma  bool
	Counts map[achievements.Slot]int
}

func readFacts(t *testing.T, records []wire.Map) []seatFacts {
	t.Helper()
	games, err := ReadAchievements(records)
	if err != nil {
		t.Fatalf("ReadAchievements() error = %v", err)
	}

	facts := make([]seatFacts, 0, len(games))
	for _, game := range games {
		counted := map[achievements.Slot]int{}
		for slot, count := range game.Counts {
			if count != 0 {
				counted[achievements.Slot(slot)] = count
			}
		}

		facts = append(facts, seatFacts{Place: game.Place, Sanma: game.Sanma, Counts: counted})
	}

	return facts
}

func gameStartFrom(seats, firstDealer int, length wire.GameType) wire.Map {
	return append(gameStart(seats),
		wire.Field{Key: wire.KeyDealer, Value: wire.Int(firstDealer)},
		wire.Field{Key: wire.KeyGameType, Value: wire.Int(length)})
}

func TestReadAchievements_WhenAWholeGameIsRead_ShouldGivePlacesOneHanchanAndTheWinsFoldCounts(t *testing.T) {
	records := roundFixture(t, "eager_game")

	facts := readFacts(t, records)

	tableWins := 0
	for s, stats := range fold(t, records).Seats {
		wins := stats.WinsRiichi + stats.WinsOpen + stats.WinsDama
		tableWins += wins
		if got := facts[s].Counts[achievements.SlotTsumo]; got != stats.Tsumo {
			t.Errorf("seat %d has %d tsumo wins, want Fold's %d", s, got, stats.Tsumo)
		}
		if got := facts[s].Counts[achievements.SlotRon]; got != wins-stats.Tsumo {
			t.Errorf("seat %d has %d ron wins, want Fold's %d", s, got, wins-stats.Tsumo)
		}
		if got := facts[s].Counts[achievements.SlotHanchanGames]; got != 1 {
			t.Errorf("seat %d has %d hanchan games, want 1", s, got)
		}
	}
	if tableWins == 0 {
		t.Error("the replay has no wins to compare")
	}

	places := make([]int, 0, len(facts))
	for _, seat := range facts {
		places = append(places, seat.Place)
	}
	if diff := cmp.Diff([]int{4, 2, 1, 3}, places); diff != "" {
		t.Errorf("places by seat mismatch (-want +got):\n%s", diff)
	}
}

func TestReadAchievements_WhenANagashiAndAKazoeAreScored_ShouldCountThemForTheirSeatsWithNoExactLimit(t *testing.T) {
	records := roundFixture(t, "nagashi")
	records = append(records, roundFixture(t, "kazoe")[1:]...)
	records = append(records, gameEnd("length",
		standing(0, 1, 700, 900), standing(1, 2, 150, -50), standing(2, 3, 100, -300), standing(3, 4, 50, -550)))

	facts := readFacts(t, records)

	want := []seatFacts{
		{Place: 1, Counts: map[achievements.Slot]int{
			achievements.SlotHanchanGames: 1, achievements.SlotFirstFromEast: 1, achievements.SlotTsumo: 1,
			achievements.SlotYakumanHands: 1, achievements.SlotKazoeYakuman: 1, achievements.SlotMenzenTsumo: 1,
			achievements.SlotIppatsu: 1, achievements.SlotDoubleRiichi: 1, achievements.SlotPinfu: 1,
			achievements.SlotTanyao: 1, achievements.SlotRyanpeikou: 1, achievements.SlotChinitsu: 1,
		}},
		{Place: 2, Counts: map[achievements.Slot]int{
			achievements.SlotHanchanGames: 1, achievements.SlotNagashiMangan: 1,
		}},
		{Place: 3, Counts: map[achievements.Slot]int{achievements.SlotHanchanGames: 1}},
		{Place: 4, Counts: map[achievements.Slot]int{achievements.SlotHanchanGames: 1}},
	}
	if diff := cmp.Diff(want, facts); diff != "" {
		t.Errorf("facts mismatch (-want +got):\n%s", diff)
	}
}

func TestReadAchievements_WhenAHandHasBothEastWinds_ShouldCountOneEastHandAndTheWinnersStartingSeat(t *testing.T) {
	hand := wire.Map{
		{Key: wire.KeyYaku, Value: wire.Array{
			wire.Map{{Key: wire.KeyYakuID, Value: wire.Int(int(play.YakuSeatWindEast))}},
			wire.Map{{Key: wire.KeyYakuID, Value: wire.Int(int(play.YakuRoundWindEast))}},
		}},
		{Key: wire.KeyHandLimit, Value: wire.Str(wire.HandLimitNone)},
	}
	records := []wire.Map{
		gameStartFrom(4, 3, wire.GameHanchan),
		event(wire.EventRoundEnd,
			wire.Field{Key: wire.KeyResultType, Value: wire.Int(wire.ResultTsumo)},
			wire.Field{Key: wire.KeyWinnerSeat, Value: wire.Int(1)},
			wire.Field{Key: wire.KeyHandResult, Value: hand}),
		gameEnd("length",
			standing(1, 1, 500, 700), standing(0, 2, 300, 100), standing(3, 3, 200, -200), standing(2, 4, 0, -600)),
	}

	facts := readFacts(t, records)

	want := []seatFacts{
		{Place: 2, Counts: map[achievements.Slot]int{achievements.SlotHanchanGames: 1}},
		{Place: 1, Counts: map[achievements.Slot]int{
			achievements.SlotHanchanGames: 1, achievements.SlotFirstFromWest: 1, achievements.SlotTsumo: 1,
			achievements.SlotEastHand: 1, achievements.SlotAnySeatWind: 1, achievements.SlotAnyRoundWind: 1,
		}},
		{Place: 4, Counts: map[achievements.Slot]int{
			achievements.SlotHanchanGames: 1, achievements.SlotFinishedAtZero: 1,
		}},
		{Place: 3, Counts: map[achievements.Slot]int{achievements.SlotHanchanGames: 1}},
	}
	if diff := cmp.Diff(want, facts); diff != "" {
		t.Errorf("facts mismatch (-want +got):\n%s", diff)
	}
}

func TestReadAchievements_WhenThreePlayersPlay_ShouldCountTheStartingSeatAmongThree(t *testing.T) {
	records := sanmaFixture(t, "game_end")
	records[0] = gameStartFrom(3, 1, wire.GameTonpusen)

	facts := readFacts(t, records)

	if len(facts) != 3 {
		t.Fatalf("got %d seats, want 3", len(facts))
	}
	for s, wantPlace := range []int{1, 3, 2} {
		seat := facts[s]
		if !seat.Sanma || seat.Place != wantPlace || seat.Counts[achievements.SlotTonpuuGames] != 1 {
			t.Errorf("seat %d = %+v, want sanma, place %d and one tonpuu", s, seat, wantPlace)
		}
	}
	if got := facts[0].Counts[achievements.SlotFirstFromWest]; got != 1 {
		t.Errorf("firsts from West = %d, want 1 for seat 0 with first dealer 1", got)
	}
}
