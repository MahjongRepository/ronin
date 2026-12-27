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
	Score  int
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

		facts = append(facts, seatFacts{Place: game.Place, Score: game.Score, Sanma: game.Sanma, Counts: counted})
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
	end := records[len(records)-1]
	records = append(records[:len(records)-1], roundFixture(t, "double_ron")[1:]...)
	records = append(records, roundFixture(t, "kans")[1:]...)
	records = append(records, end)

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
		if got := facts[s].Counts[achievements.SlotDamaten]; got != stats.WinsDama {
			t.Errorf("seat %d has %d damaten wins, want Fold's %d", s, got, stats.WinsDama)
		}
		if got := facts[s].Counts[achievements.SlotHanchanWithoutDealIn] == 1; got != (stats.DealIns == 0) {
			t.Errorf("seat %d finished without dealing in = %v, but Fold has %d deal-ins", s, got, stats.DealIns)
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
		{Place: 1, Score: 70_000, Counts: map[achievements.Slot]int{
			achievements.SlotHanchanGames: 1, achievements.SlotFirstFromEast: 1, achievements.SlotTsumo: 1,
			achievements.SlotYakumanHands: 1, achievements.SlotKazoeYakuman: 1, achievements.SlotMenzenTsumo: 1,
			achievements.SlotIppatsu: 1, achievements.SlotDoubleRiichi: 1, achievements.SlotPinfu: 1,
			achievements.SlotTanyao: 1, achievements.SlotRyanpeikou: 1, achievements.SlotChinitsu: 1,
			achievements.SlotHanchanWithoutDealIn: 1,
		}},
		{Place: 2, Score: 15_000, Counts: map[achievements.Slot]int{
			achievements.SlotHanchanGames: 1, achievements.SlotNagashiMangan: 1,
			achievements.SlotHanchanWithoutDealIn: 1,
		}},
		{Place: 3, Score: 10_000, Counts: map[achievements.Slot]int{
			achievements.SlotHanchanGames: 1, achievements.SlotHanchanWithoutDealIn: 1,
		}},
		{Place: 4, Score: 5_000, Counts: map[achievements.Slot]int{
			achievements.SlotHanchanGames: 1, achievements.SlotHanchanWithoutDealIn: 1,
		}},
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
		{Place: 2, Score: 30_000, Counts: map[achievements.Slot]int{
			achievements.SlotHanchanGames: 1, achievements.SlotHanchanWithoutDealIn: 1,
		}},
		{Place: 1, Score: 50_000, Counts: map[achievements.Slot]int{
			achievements.SlotHanchanGames: 1, achievements.SlotFirstFromWest: 1, achievements.SlotTsumo: 1,
			achievements.SlotEastHand: 1, achievements.SlotAnySeatWind: 1, achievements.SlotAnyRoundWind: 1,
			achievements.SlotDamaten: 1, achievements.SlotHanchanWithoutDealIn: 1,
		}},
		{Place: 4, Counts: map[achievements.Slot]int{
			achievements.SlotHanchanGames: 1, achievements.SlotFinishedAtZero: 1,
			achievements.SlotHanchanWithoutDealIn: 1,
		}},
		{Place: 3, Score: 20_000, Counts: map[achievements.Slot]int{
			achievements.SlotHanchanGames: 1, achievements.SlotHanchanWithoutDealIn: 1,
		}},
	}
	if diff := cmp.Diff(want, facts); diff != "" {
		t.Errorf("facts mismatch (-want +got):\n%s", diff)
	}
}

func TestReadAchievements_WhenWinsFollowARiichiACallAndNeither_ShouldCountOneDamatenAndTheYakumanDealIn(t *testing.T) {
	seat, called := seatAndTile(t, 1, 4)
	from, _ := seatAndTile(t, 0, 4)
	chi, err := wire.PackMeld(wire.Meld{
		Caller: seat, From: play.Some(from), Kind: play.MeldChi,
		Tiles: tileIDs(t, 0, 4, 8), Called: play.Some(called),
	})
	if err != nil {
		t.Fatalf("PackMeld() error = %v", err)
	}

	ron := func(loser int, limit string) wire.Map {
		win := wire.Map{
			{Key: wire.KeyWinnerSeat, Value: wire.Int(1)},
			{Key: wire.KeyHandResult, Value: wire.Map{
				{Key: wire.KeyYaku, Value: wire.Array{}},
				{Key: wire.KeyHandLimit, Value: wire.Str(limit)},
			}},
		}

		return event(wire.EventRoundEnd,
			wire.Field{Key: wire.KeyResultType, Value: wire.Int(wire.ResultRon)},
			wire.Field{Key: wire.KeyLoserSeat, Value: wire.Int(loser)},
			wire.Field{Key: wire.KeyWinners, Value: wire.Array{win}})
	}
	records := []wire.Map{
		gameStartFrom(4, 0, wire.GameHanchan),
		event(wire.EventRoundStarted),
		event(wire.EventRiichiDeclared, wire.Field{Key: wire.KeySeat, Value: wire.Int(1)}),
		ron(0, wire.HandLimitNone),
		event(wire.EventRoundStarted),
		event(wire.EventMeld, wire.Field{Key: wire.KeyPackedMeld, Value: wire.Int(chi)}),
		ron(0, wire.HandLimitNone),
		event(wire.EventRoundStarted),
		ron(2, play.LimitYakuman.String()),
		gameEnd("length",
			standing(1, 1, 700, 900), standing(3, 2, 250, 50), standing(0, 3, 150, -250), standing(2, 4, -100, -700)),
	}

	facts := readFacts(t, records)

	type dealing struct{ Damaten, YakumanDealIns, WithoutDealIn int }
	var got []dealing
	for _, seat := range facts {
		got = append(got, dealing{
			seat.Counts[achievements.SlotDamaten],
			seat.Counts[achievements.SlotYakumanDealIns],
			seat.Counts[achievements.SlotHanchanWithoutDealIn],
		})
	}
	if diff := cmp.Diff([]dealing{{0, 0, 0}, {1, 0, 1}, {0, 1, 0}, {0, 0, 1}}, got); diff != "" {
		t.Errorf("damaten, yakuman deal-ins and games without a deal-in by seat mismatch (-want +got):\n%s", diff)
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
