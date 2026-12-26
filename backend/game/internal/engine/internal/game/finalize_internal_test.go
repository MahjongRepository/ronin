package game

import (
	"slices"
	"testing"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine/internal/rules"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
)

func seat(t *testing.T, n int) tile.Seat {
	t.Helper()
	got, ok := tile.NewSeat(n)
	if !ok {
		t.Fatalf("NewSeat(%d) refused", n)
	}

	return got
}

func tsumo(t *testing.T, winner int) play.RoundResult {
	t.Helper()
	return play.Tsumo{Win: play.WinResult{Winner: seat(t, winner)}}
}

func ron(t *testing.T, winners []int, discarder int) play.RoundResult {
	t.Helper()
	wins := make([]play.WinResult, 0, len(winners))
	for _, winner := range winners {
		wins = append(wins, play.WinResult{Winner: seat(t, winner)})
	}

	return play.Ron{Discarder: seat(t, discarder), Wins: wins}
}

func drawWithNagashi(t *testing.T, tenpaiSeats []int, nagashi []play.NagashiRiver) play.RoundResult {
	t.Helper()
	tenpai := make([]play.ShownHand, 0, len(tenpaiSeats))
	for _, n := range tenpaiSeats {
		tenpai = append(tenpai, play.ShownHand{Seat: seat(t, n)})
	}

	return play.ExhaustiveDraw{Tenpai: tenpai, Nagashi: nagashi}
}

func draw(t *testing.T, tenpaiSeats []int) play.RoundResult {
	t.Helper()
	return drawWithNagashi(t, tenpaiSeats, nil)
}

func nagashi(t *testing.T, tenpaiSeats []int) play.RoundResult {
	t.Helper()
	return drawWithNagashi(t, tenpaiSeats, []play.NagashiRiver{{Seat: seat(t, 1)}})
}

func abortive() play.RoundResult {
	return play.Abortive{Kind: play.FourWinds{}}
}

func at(t *testing.T, uniqueDealers int, wind tile.Wind, dealer, honba int) position {
	t.Helper()
	return position{dealer: seat(t, dealer), wind: wind, uniqueDealers: uniqueDealers, honba: honba}
}

func eastOne(t *testing.T, honba int) position {
	t.Helper()
	return at(t, 1, tile.East, 0, honba)
}

type rotation struct {
	honba   int
	rotated bool
}

func rotationAfter(before position, result play.RoundResult) rotation {
	after := before.after(result, tile.FourPlayer)
	return rotation{honba: after.honba, rotated: after.dealer != before.dealer}
}

type ending struct {
	cause play.GameEndCause
	ends  bool
}

func playsOn() ending {
	return ending{}
}

func endsBy(cause play.GameEndCause) ending {
	return ending{cause: cause, ends: true}
}

func causeAfter(t *testing.T, ended position, result play.RoundResult, scores [tile.MaxSeats]int) ending {
	t.Helper()
	cause, ends := gameEndCause(ended, ended.after(result, tile.FourPlayer), result, scores, seat(t, 0), play.RulesetTenhou4P)
	return ending{cause: cause, ends: ends}
}

func TestPositionAfter_WhenTheDealerWinsByTsumo_ShouldKeepTheDealAndAddHonba(t *testing.T) {
	next := eastOne(t, 0).after(tsumo(t, 0), tile.FourPlayer)
	if next.dealer != seat(t, 0) || next.uniqueDealers != 1 || next.honba != 1 {
		t.Errorf("after = %+v, want dealer 0, 1 unique dealer, 1 honba", next)
	}
}

func TestPositionAfter_WhenTheDealerWinsInADoubleRon_ShouldKeepTheDealAndAddHonba(t *testing.T) {
	if got := rotationAfter(eastOne(t, 2), ron(t, []int{0, 2}, 1)); got != (rotation{honba: 3}) {
		t.Errorf("rotation = %+v, want 3 honba kept", got)
	}
}

func TestPositionAfter_WhenTheDealerIsTenpaiAtADraw_ShouldKeepTheDealAndAddHonba(t *testing.T) {
	if got := rotationAfter(eastOne(t, 1), draw(t, []int{0, 1})); got != (rotation{honba: 2}) {
		t.Errorf("rotation = %+v, want 2 honba kept", got)
	}
}

func TestPositionAfter_WhenTheDealerIsNotenAtADraw_ShouldPassTheDealOnAndAddHonba(t *testing.T) {
	next := eastOne(t, 1).after(draw(t, []int{1, 2}), tile.FourPlayer)
	if next.dealer != seat(t, 1) || next.honba != 2 {
		t.Errorf("after = %+v, want dealer 1, 2 honba", next)
	}
}

func TestPositionAfter_WhenTheRoundIsAborted_ShouldKeepTheDealAndAddHonba(t *testing.T) {
	if got := rotationAfter(eastOne(t, 0), abortive()); got != (rotation{honba: 1}) {
		t.Errorf("rotation = %+v, want 1 honba kept", got)
	}
}

func TestPositionAfter_WhenANonDealerWinsByTsumo_ShouldPassTheDealOnAndResetHonba(t *testing.T) {
	next := eastOne(t, 3).after(tsumo(t, 2), tile.FourPlayer)
	if next.dealer != seat(t, 1) || next.uniqueDealers != 2 || next.honba != 0 {
		t.Errorf("after = %+v, want dealer 1, 2 unique dealers, 0 honba", next)
	}
}

func TestPositionAfter_WhenADoubleRonLeavesOutTheDealer_ShouldPassTheDealOnAndResetHonba(t *testing.T) {
	if got := rotationAfter(eastOne(t, 2), ron(t, []int{1, 3}, 2)); got != (rotation{rotated: true}) {
		t.Errorf("rotation = %+v, want 0 honba rotated", got)
	}
}

func TestPositionAfter_WhenEverySeatIsNotenAtADraw_ShouldPassTheDealOnAndAddHonba(t *testing.T) {
	if got := rotationAfter(eastOne(t, 0), draw(t, nil)); got != (rotation{honba: 1, rotated: true}) {
		t.Errorf("rotation = %+v, want 1 honba rotated", got)
	}
}

func TestPositionAfter_WhenTheDealerAtSeatThreePassesTheDeal_ShouldWrapToSeatZeroInSouth(t *testing.T) {
	next := at(t, 4, tile.East, 3, 0).after(tsumo(t, 1), tile.FourPlayer)
	if next.dealer != seat(t, 0) || next.wind != tile.South {
		t.Errorf("after = %+v, want dealer 0 in South", next)
	}
}

func TestPositionAfter_WhenNagashiManganPaysWithTheDealerTenpai_ShouldKeepTheDealAndAddHonba(t *testing.T) {
	if got := rotationAfter(eastOne(t, 2), nagashi(t, []int{0, 1})); got != (rotation{honba: 3}) {
		t.Errorf("rotation = %+v, want 3 honba kept", got)
	}
}

func TestPositionAfter_WhenNagashiManganPaysWithTheDealerNoten_ShouldPassTheDealOnAndAddHonba(t *testing.T) {
	if got := rotationAfter(eastOne(t, 0), nagashi(t, []int{1})); got != (rotation{honba: 1, rotated: true}) {
		t.Errorf("rotation = %+v, want 1 honba rotated", got)
	}
}

func TestPositionAfter_WhenTheDealRepeats_ShouldStillCountTheRound(t *testing.T) {
	renchan := eastOne(t, 0).after(abortive(), tile.FourPlayer)
	if got := renchan.after(tsumo(t, 1), tile.FourPlayer).roundNumber; got != 2 {
		t.Errorf("round number = %d, want 2", got)
	}
}

func TestPositionAfter_WhenTheDealPassesToTheNinthToTwelfthDealer_ShouldPlayWest(t *testing.T) {
	for uniqueDealers := 8; uniqueDealers < 12; uniqueDealers++ {
		dealer := (uniqueDealers - 1) % tile.MaxSeats
		ended := at(t, uniqueDealers, windOf(uniqueDealers, tile.FourPlayer), dealer, 0)
		next := ended.after(tsumo(t, (dealer+1)%tile.MaxSeats), tile.FourPlayer)
		if next.uniqueDealers != uniqueDealers+1 || next.dealer != tile.FourPlayer.Next(ended.dealer) || next.wind != tile.West {
			t.Errorf("after %d unique dealers = %+v, want the next dealer in West", uniqueDealers, next)
		}
	}
}

func TestGameEndCause_WhenEastEnds_ShouldPlayOn(t *testing.T) {
	ended := at(t, 4, tile.East, 3, 0)
	if got := causeAfter(t, ended, draw(t, nil), [tile.MaxSeats]int{35000, 35000, 35000, 35000}); got != playsOn() {
		t.Errorf("end = %+v, want play on", got)
	}
}

func TestGameEndCause_WhenSouthEndsWithASeatAtTheThreshold_ShouldEndByLength(t *testing.T) {
	ended := at(t, 8, tile.South, 3, 0)
	got := causeAfter(t, ended, draw(t, nil), [tile.MaxSeats]int{35000, 21667, 21667, 21666})
	if got != endsBy(play.EndLength) {
		t.Errorf("end = %+v, want by length", got)
	}
}

func TestGameEndCause_WhenSouthEndsWithNoSeatAtTheThreshold_ShouldPlayWestOnlyWhereTheRulesetHasIt(t *testing.T) {
	ended := at(t, 8, tile.South, 3, 0)
	result := draw(t, nil)
	scores := [tile.MaxSeats]int{29900, 29900, 29900, 29900}

	westCause, westEnds := gameEndCause(ended, ended.after(result, tile.FourPlayer), result, scores, seat(t, 0), play.RulesetTenhou4P)
	if got := (ending{cause: westCause, ends: westEnds}); got != playsOn() {
		t.Errorf("end with a West round = %+v, want play on", got)
	}

	cause, ends := gameEndCause(ended, ended.after(result, tile.FourPlayer), result, scores, seat(t, 0), play.RulesetRRC4P)
	if got := (ending{cause: cause, ends: ends}); got != endsBy(play.EndLength) {
		t.Errorf("end without a West round = %+v, want by length", got)
	}
}

func TestGameEndCause_WhenAScoreFallsBelowZero_ShouldEndByTobi(t *testing.T) {
	got := causeAfter(t, eastOne(t, 0), tsumo(t, 1), [tile.MaxSeats]int{33367, 33367, 33366, -100})
	if got != endsBy(play.EndTobi) {
		t.Errorf("end = %+v, want by tobi", got)
	}
}

func TestGameEndCause_WhenAScoreIsExactlyZero_ShouldPlayOn(t *testing.T) {
	got := causeAfter(t, eastOne(t, 0), tsumo(t, 1), [tile.MaxSeats]int{33334, 33333, 33333, 0})
	if got != playsOn() {
		t.Errorf("end = %+v, want play on", got)
	}
}

func TestGameEndCause_WhenAWestRoundEndsWithASeatAtTheThreshold_ShouldEndByTarget(t *testing.T) {
	westOne := causeAfter(t, at(t, 9, tile.West, 0, 0), tsumo(t, 1), [tile.MaxSeats]int{30000, 25000, 22000, 23000})
	if westOne != endsBy(play.EndTargetReached) {
		t.Errorf("end after West 1 = %+v, want by target", westOne)
	}

	westTwo := causeAfter(t, at(t, 10, tile.West, 1, 0), tsumo(t, 2), [tile.MaxSeats]int{35000, 20000, 22000, 23000})
	if westTwo != endsBy(play.EndTargetReached) {
		t.Errorf("end after West 2 = %+v, want by target", westTwo)
	}
}

func TestGameEndCause_WhenAWestRoundEndsWithNoSeatAtTheThreshold_ShouldPlayOn(t *testing.T) {
	got := causeAfter(t, at(t, 9, tile.West, 0, 0), tsumo(t, 1), [tile.MaxSeats]int{29000, 25000, 23000, 23000})
	if got != playsOn() {
		t.Errorf("end = %+v, want play on", got)
	}
}

func TestGameEndCause_WhenSouthThreeEndsWithASeatAtTheThreshold_ShouldPlayOn(t *testing.T) {
	got := causeAfter(t, at(t, 6, tile.South, 1, 0), tsumo(t, 2), [tile.MaxSeats]int{35000, 20000, 22000, 23000})
	if got != playsOn() {
		t.Errorf("end = %+v, want play on", got)
	}
}

func TestGameEndCause_WhenAWestDealerWinsAtTheThreshold_ShouldEndByTarget(t *testing.T) {
	ended := at(t, 9, tile.West, 0, 0)
	if next := ended.after(tsumo(t, 0), tile.FourPlayer); next.uniqueDealers != 9 || next.dealer != seat(t, 0) {
		t.Errorf("after = %+v, want dealer 0 again, 9 unique dealers", next)
	}

	got := causeAfter(t, ended, tsumo(t, 0), [tile.MaxSeats]int{30000, 24000, 23000, 23000})
	if got != endsBy(play.EndTargetReached) {
		t.Errorf("end = %+v, want by target", got)
	}
}

func TestGameEndCause_WhenAWestDealerWinsBelowTheThreshold_ShouldPlayOn(t *testing.T) {
	got := causeAfter(t, at(t, 9, tile.West, 0, 0), tsumo(t, 0), [tile.MaxSeats]int{29000, 24000, 24000, 23000})
	if got != playsOn() {
		t.Errorf("end = %+v, want play on", got)
	}
}

func TestGameEndCause_WhenAWestDealerIsTenpaiAtTheThreshold_ShouldEndByTarget(t *testing.T) {
	ended := at(t, 10, tile.West, 1, 0)
	if next := ended.after(draw(t, []int{1}), tile.FourPlayer); next.dealer != seat(t, 1) {
		t.Errorf("after = %+v, want dealer 1 again", next)
	}

	got := causeAfter(t, ended, draw(t, []int{1}), [tile.MaxSeats]int{24000, 31000, 22000, 23000})
	if got != endsBy(play.EndTargetReached) {
		t.Errorf("end = %+v, want by target", got)
	}
}

func TestGameEndCause_WhenAWestDealerIsTenpaiBelowTheThreshold_ShouldPlayOn(t *testing.T) {
	got := causeAfter(t, at(t, 10, tile.West, 1, 0), draw(t, []int{1}), [tile.MaxSeats]int{29000, 24000, 24000, 23000})
	if got != playsOn() {
		t.Errorf("end = %+v, want play on", got)
	}
}

func TestGameEndCause_WhenTheDealerWinsFromSouthFourOn_ShouldEndOnlyInFirstPlaceAtTheThreshold(t *testing.T) {
	cases := []struct {
		name          string
		uniqueDealers int
		wind          tile.Wind
		dealer        int
		scores        [tile.MaxSeats]int
		want          ending
	}{
		{name: "first place at the threshold", uniqueDealers: 8, wind: tile.South, dealer: 3, scores: [tile.MaxSeats]int{24000, 23000, 23000, 30000}, want: endsBy(play.EndLength)},
		{name: "first place below the threshold", uniqueDealers: 8, wind: tile.South, dealer: 3, scores: [tile.MaxSeats]int{24000, 23000, 23000, 29900}, want: playsOn()},
		{name: "dealer not in first place", uniqueDealers: 8, wind: tile.South, dealer: 3, scores: [tile.MaxSeats]int{24000, 32000, 23000, 31000}, want: playsOn()},
		{name: "dealer tied for first place", uniqueDealers: 8, wind: tile.South, dealer: 3, scores: [tile.MaxSeats]int{30000, 23000, 23000, 30000}, want: playsOn()},
		{name: "west dealer reaches the target", uniqueDealers: 9, wind: tile.West, dealer: 0, scores: [tile.MaxSeats]int{30000, 30000, 20000, 20000}, want: endsBy(play.EndTargetReached)},
		{name: "west dealer first place below the threshold", uniqueDealers: 12, wind: tile.West, dealer: 3, scores: [tile.MaxSeats]int{31000, 23000, 23000, 23000}, want: playsOn()},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			ended := at(t, tc.uniqueDealers, tc.wind, tc.dealer, 0)
			if got := causeAfter(t, ended, tsumo(t, tc.dealer), tc.scores); got != tc.want {
				t.Errorf("end with %v = %+v, want %+v", tc.scores, got, tc.want)
			}
		})
	}
}

func TestGameEndCause_WhenTheSouthFourDealerIsTenpaiInFirstPlaceAtTheThreshold_ShouldEndByLength(t *testing.T) {
	ended := at(t, 8, tile.South, 3, 0)
	scores := [tile.MaxSeats]int{24000, 23000, 23000, 30000}
	if got := causeAfter(t, ended, draw(t, []int{3}), scores); got != endsBy(play.EndLength) {
		t.Errorf("end after a draw = %+v, want by length", got)
	}

	if got := causeAfter(t, ended, nagashi(t, []int{3}), scores); got != endsBy(play.EndLength) {
		t.Errorf("end after nagashi mangan = %+v, want by length", got)
	}
}

func TestGameEndCause_WhenTheSouthThreeWinnerBecomesTheFirstPlacedDealer_ShouldPlaySouthFour(t *testing.T) {
	got := causeAfter(t, at(t, 7, tile.South, 2, 0), tsumo(t, 3), [tile.MaxSeats]int{23000, 23000, 23000, 31000})
	if got != playsOn() {
		t.Errorf("end = %+v, want play on", got)
	}
}

func TestGameEndCause_WhenADoubleRonLiftsOnlyTheNonDealerToTheThreshold_ShouldRepeatTheDeal(t *testing.T) {
	got := causeAfter(t, at(t, 9, tile.West, 0, 0), ron(t, []int{0, 1}, 2), [tile.MaxSeats]int{28000, 32000, 20000, 20000})
	if got != playsOn() {
		t.Errorf("end = %+v, want play on", got)
	}
}

func TestGameEndCause_WhenWestFourAbortsWithTheDealerFirstAtTheThreshold_ShouldRepeatTheDeal(t *testing.T) {
	got := causeAfter(t, at(t, 12, tile.West, 3, 0), abortive(), [tile.MaxSeats]int{23000, 23000, 23000, 31000})
	if got != playsOn() {
		t.Errorf("end = %+v, want play on", got)
	}
}

func TestGameEndCause_WhenANonDealerWinsWestFour_ShouldEndByExtensionLimit(t *testing.T) {
	ended := at(t, 12, tile.West, 3, 0)
	if next := ended.after(tsumo(t, 1), tile.FourPlayer); next.uniqueDealers != 13 {
		t.Errorf("unique dealers after = %d, want 13", next.uniqueDealers)
	}

	got := causeAfter(t, ended, tsumo(t, 1), [tile.MaxSeats]int{25000, 25000, 25000, 25000})
	if got != endsBy(play.EndExtensionLimit) {
		t.Errorf("end = %+v, want by extension limit", got)
	}
}

func TestGameEndCause_WhenTheWestFourDealerIsNotenAtADraw_ShouldEndByExtensionLimit(t *testing.T) {
	got := causeAfter(t, at(t, 12, tile.West, 3, 0), draw(t, []int{0}), [tile.MaxSeats]int{25000, 25000, 25000, 25000})
	if got != endsBy(play.EndExtensionLimit) {
		t.Errorf("end = %+v, want by extension limit", got)
	}
}

func TestGameEndCause_WhenTheWestFourDealerWinsBelowTheThreshold_ShouldPlayOn(t *testing.T) {
	ended := at(t, 12, tile.West, 3, 0)
	if next := ended.after(tsumo(t, 3), tile.FourPlayer); next.uniqueDealers != 12 || next.dealer != seat(t, 3) {
		t.Errorf("after = %+v, want dealer 3 again, 12 unique dealers", next)
	}

	got := causeAfter(t, ended, tsumo(t, 3), [tile.MaxSeats]int{29000, 24000, 24000, 23000})
	if got != playsOn() {
		t.Errorf("end = %+v, want play on", got)
	}
}

func TestGameEndCause_WhenTheWestFourDealerWinsAtTheThreshold_ShouldEndByTarget(t *testing.T) {
	got := causeAfter(t, at(t, 12, tile.West, 3, 0), tsumo(t, 3), [tile.MaxSeats]int{23000, 23000, 24000, 30000})
	if got != endsBy(play.EndTargetReached) {
		t.Errorf("end = %+v, want by target", got)
	}
}

func TestGameEndCause_WhenTheGameIsATonpusen_ShouldEndAfterEastOrInASuddenDeathSouth(t *testing.T) {
	fourPlayer, threePlayer := play.RulesetRonin4PTonpusen, play.RulesetRonin3PTonpusen
	cases := []struct {
		name          string
		ruleset       play.Ruleset
		uniqueDealers int
		dealer        int
		winner        int
		scores        [tile.MaxSeats]int
		want          ending
	}{
		{name: "east 3 with a seat at the threshold", ruleset: fourPlayer, uniqueDealers: 3, dealer: 2, winner: 0, scores: [tile.MaxSeats]int{40000, 20000, 20000, 20000}, want: playsOn()},
		{name: "east 4 with a seat at the threshold", ruleset: fourPlayer, uniqueDealers: 4, dealer: 3, winner: 0, scores: [tile.MaxSeats]int{30000, 24000, 23000, 23000}, want: endsBy(play.EndLength)},
		{name: "east 4 with nobody at the threshold", ruleset: fourPlayer, uniqueDealers: 4, dealer: 3, winner: 0, scores: [tile.MaxSeats]int{29900, 24100, 23000, 23000}, want: playsOn()},
		{name: "east 4 won by the leading dealer", ruleset: fourPlayer, uniqueDealers: 4, dealer: 3, winner: 3, scores: [tile.MaxSeats]int{24000, 23000, 23000, 30000}, want: endsBy(play.EndLength)},
		{name: "east 4 won by a dealer in second place", ruleset: fourPlayer, uniqueDealers: 4, dealer: 3, winner: 3, scores: [tile.MaxSeats]int{31000, 20000, 19000, 30000}, want: playsOn()},
		{name: "south 1 with a seat at the threshold", ruleset: fourPlayer, uniqueDealers: 5, dealer: 0, winner: 1, scores: [tile.MaxSeats]int{24000, 30000, 23000, 23000}, want: endsBy(play.EndTargetReached)},
		{name: "south 4 with nobody at the threshold", ruleset: fourPlayer, uniqueDealers: 8, dealer: 3, winner: 0, scores: [tile.MaxSeats]int{25000, 25000, 25000, 25000}, want: endsBy(play.EndExtensionLimit)},
		{name: "sanma east 3 with a seat at the threshold", ruleset: threePlayer, uniqueDealers: 3, dealer: 2, winner: 0, scores: [tile.MaxSeats]int{40000, 33000, 32000}, want: endsBy(play.EndLength)},
		{name: "sanma east 3 with nobody at the threshold", ruleset: threePlayer, uniqueDealers: 3, dealer: 2, winner: 0, scores: [tile.MaxSeats]int{39000, 33000, 33000}, want: playsOn()},
		{name: "sanma south 3 with nobody at the threshold", ruleset: threePlayer, uniqueDealers: 6, dealer: 2, winner: 0, scores: [tile.MaxSeats]int{35000, 35000, 35000}, want: endsBy(play.EndExtensionLimit)},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			table := tc.ruleset.Table()
			ended := at(t, tc.uniqueDealers, windOf(tc.uniqueDealers, table), tc.dealer, 0)
			result := tsumo(t, tc.winner)
			cause, ends := gameEndCause(ended, ended.after(result, table), result, tc.scores, seat(t, 0), tc.ruleset)
			if got := (ending{cause: cause, ends: ends}); got != tc.want {
				t.Errorf("end with %v = %+v, want %+v", tc.scores, got, tc.want)
			}
		})
	}
}

func TestGameEndCause_WhenARuleIsVaried_ShouldEndOnlyAsThatRuleSays(t *testing.T) {
	cases := []struct {
		name        string
		variation   play.Variations
		ended       position
		winner      int
		scores      [tile.MaxSeats]int
		standard    ending
		underVaried ending
	}{
		{
			name: "no tobi", variation: play.VariationNoTobi, ended: eastOne(t, 0), winner: 1,
			scores: [tile.MaxSeats]int{33400, 33400, 33300, -100}, standard: endsBy(play.EndTobi), underVaried: playsOn(),
		},
		{
			name: "no agariyame", variation: play.VariationNoAgariyame, ended: at(t, 8, tile.South, 3, 0), winner: 3,
			scores: [tile.MaxSeats]int{20000, 20000, 20000, 40000}, standard: endsBy(play.EndLength), underVaried: playsOn(),
		},
		{
			name: "no agariyame in west", variation: play.VariationNoAgariyame, ended: at(t, 9, tile.West, 0, 0), winner: 0,
			scores: [tile.MaxSeats]int{31000, 23000, 23000, 23000}, standard: endsBy(play.EndTargetReached), underVaried: playsOn(),
		},
		{
			name: "split ties with the dealer tied for first", variation: play.VariationSplitTies, ended: at(t, 8, tile.South, 3, 0), winner: 3,
			scores: [tile.MaxSeats]int{30000, 20000, 20000, 30000}, standard: playsOn(), underVaried: endsBy(play.EndLength),
		},
		{
			name: "a start above the target raises the target", variation: startingScore(t, 40000), ended: at(t, 8, tile.South, 3, 0), winner: 0,
			scores: [tile.MaxSeats]int{39900, 39900, 39900, 39300}, standard: endsBy(play.EndLength), underVaried: playsOn(),
		},
		{
			name: "no extension", variation: play.VariationNoExtension, ended: at(t, 8, tile.South, 3, 0), winner: 0,
			scores: [tile.MaxSeats]int{29900, 29900, 20100, 20100}, standard: playsOn(), underVaried: endsBy(play.EndLength),
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			result := tsumo(t, tc.winner)
			under := func(ruleset play.Ruleset) ending {
				cause, ends := gameEndCause(tc.ended, tc.ended.after(result, tile.FourPlayer), result, tc.scores, seat(t, 0), ruleset)
				return ending{cause: cause, ends: ends}
			}

			if got := under(play.RulesetRonin4P); got != tc.standard {
				t.Errorf("end under Ronin's rules = %+v, want %+v", got, tc.standard)
			}

			if got := under(play.RulesetRonin4P.With(tc.variation)); got != tc.underVaried {
				t.Errorf("end under the varied rule = %+v, want %+v", got, tc.underVaried)
			}
		})
	}
}

func TestFinalStandings_WhenTheTableHasNoOkaAWideUmaAndSplitTies_ShouldShareTheTiedPlacesUmaEvenly(t *testing.T) {
	ruleset := play.RulesetRonin4P.With(startingScore(t, 30000) | play.VariationNoOka | play.VariationWideUma | play.VariationSplitTies)
	scores := [tile.MaxSeats]int{20000, 45000, 45000, 10000}

	got := finalStandings(scores, 0, seat(t, 0), play.EndLength, rules.Of(ruleset), tile.FourPlayer)

	if want := [tile.MaxSeats]int{-200, 350, 350, -500}; got.Points != want {
		t.Errorf("points = %v, want %v", got.Points, want)
	}
	if want := [tile.MaxSeats]int{3, 1, 1, 4}; got.Placements != want {
		t.Errorf("places = %v, want %v", got.Placements, want)
	}
}

func TestFinalStandings_WhenTheStartOrTheOkaIsVaried_ShouldKeepOneOutOfTheOther(t *testing.T) {
	standardStart := [tile.MaxSeats]int{45000, 30000, 20000, 5000}
	highStart := [tile.MaxSeats]int{60000, 45000, 35000, 20000}
	tests := []struct {
		name       string
		variations play.Variations
		scores     [tile.MaxSeats]int
		want       [tile.MaxSeats]int
	}{
		{"the standard start without oka", play.VariationNoOka, standardStart, [tile.MaxSeats]int{400, 150, -150, -400}},
		{"a high start with oka", startingScore(t, 40000), highStart, [tile.MaxSeats]int{550, 100, -200, -450}},
		{"a high start without oka", startingScore(t, 40000) | play.VariationNoOka, highStart, [tile.MaxSeats]int{400, 150, -150, -400}},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			ruleset := play.RulesetRonin4P.With(tc.variations)

			got := finalStandings(tc.scores, 0, seat(t, 0), play.EndLength, rules.Of(ruleset), tile.FourPlayer)

			if got.Points != tc.want {
				t.Errorf("points = %v, want %v", got.Points, tc.want)
			}
		})
	}
}

func startingScore(t *testing.T, score int) play.Variations {
	t.Helper()
	variation, ok := play.VaryStartingScore(score)
	if !ok {
		t.Fatalf("no table plays from %d points", score)
	}

	return variation
}

func rankedPlaces() [tile.MaxSeats]int {
	return [tile.MaxSeats]int{0, 1, 2, 3}
}

func TestFinalPoints_WhenScoresAreEqual_ShouldGiveEachPlaceItsUma(t *testing.T) {
	want := [tile.MaxSeats]int{350, 50, -150, -250}
	if got := finalPoints([tile.MaxSeats]int{25000, 25000, 25000, 25000}, rankedPlaces(), rules.Tenhou4P(), tile.FourPlayer); got != want {
		t.Errorf("finalPoints = %v, want %v", got, want)
	}
}

func TestFinalPoints_WhenScoresTie_ShouldGiveTheOkaToFirstPlaceOnly(t *testing.T) {
	want := [tile.MaxSeats]int{400, 100, -200, -300}
	if got := finalPoints([tile.MaxSeats]int{30000, 30000, 20000, 20000}, rankedPlaces(), rules.Tenhou4P(), tile.FourPlayer); got != want {
		t.Errorf("finalPoints = %v, want %v", got, want)
	}
}

func TestFinalPoints_WhenARawScoreIsNegative_ShouldStillSumToZero(t *testing.T) {
	want := [tile.MaxSeats]int{650, 50, -150, -550}
	if got := finalPoints([tile.MaxSeats]int{55000, 25000, 25000, -5000}, rankedPlaces(), rules.Tenhou4P(), tile.FourPlayer); got != want {
		t.Errorf("finalPoints = %v, want %v", got, want)
	}
}

func TestFinalPoints_WhenScoresHaveHundreds_ShouldKeepThemUnrounded(t *testing.T) {
	want := [tile.MaxSeats]int{406, 105, -205, -306}
	if got := finalPoints([tile.MaxSeats]int{30600, 30500, 19500, 19400}, rankedPlaces(), rules.Tenhou4P(), tile.FourPlayer); got != want {
		t.Errorf("finalPoints = %v, want %v", got, want)
	}
}

func TestFinalPoints_WhenTheRulesetRoundsThem_ShouldRoundHalvesAwayFromZeroAndLeaveFirstPlaceTheRest(t *testing.T) {
	rounding := rules.Tenhou4P()
	rounding.RoundFinalPoints = true

	want := [tile.MaxSeats]int{410, 110, -210, -310}
	if got := finalPoints([tile.MaxSeats]int{30600, 30500, 19500, 19400}, rankedPlaces(), rounding, tile.FourPlayer); got != want {
		t.Errorf("finalPoints = %v, want %v", got, want)
	}
}

func TestFinalPoints_WhenATieSplitsABonusThatDoesNotDivide_ShouldGiveTheRemainderToTheFirstOfThem(t *testing.T) {
	want := [tile.MaxSeats]int{500, -166, -167, -167}
	if got := finalPoints([tile.MaxSeats]int{40000, 20000, 20000, 20000}, [tile.MaxSeats]int{0, 1, 1, 1}, rules.Tenhou4P(), tile.FourPlayer); got != want {
		t.Errorf("finalPoints = %v, want %v", got, want)
	}
}

func TestFinalStandings_WhenTheRulesetSplitsTies_ShouldShareThePlaceItsUmaAndTheLeftoverSticks(t *testing.T) {
	standings := finalStandings([tile.MaxSeats]int{35000, 25000, 24000, 35000}, 1, seat(t, 0), play.EndLength, rules.RRC4P(), tile.FourPlayer)

	want := play.Standings{
		Cause:      play.EndLength,
		Scores:     [tile.MaxSeats]int{35500, 25000, 24000, 35500},
		Placements: [tile.MaxSeats]int{1, 3, 4, 1},
		Points:     [tile.MaxSeats]int{255, -150, -360, 255},
	}
	if standings != want {
		t.Errorf("standings = %+v, want %+v", standings, want)
	}
}

func TestFinalStandings_WhenThreeTiedLeadersSplitOneStick_ShouldGiveTheSpareHundredToTheSeatNearestTheFirstDealer(t *testing.T) {
	standings := finalStandings([tile.MaxSeats]int{29000, 30000, 30000, 30000}, 1, seat(t, 2), play.EndLength, rules.RRC4P(), tile.FourPlayer)

	want := play.Standings{
		Cause:      play.EndLength,
		Scores:     [tile.MaxSeats]int{29000, 30300, 30400, 30300},
		Placements: [tile.MaxSeats]int{4, 1, 1, 1},
		Points:     [tile.MaxSeats]int{-310, 103, 104, 103},
	}
	if standings != want {
		t.Errorf("standings = %+v, want %+v", standings, want)
	}

	ranked := []tile.Seat{seat(t, 2), seat(t, 3), seat(t, 1), seat(t, 0)}
	if got := standings.Ranked(seat(t, 2), tile.FourPlayer); !slices.Equal(got, ranked) {
		t.Errorf("ranked = %v, want %v", got, ranked)
	}
}

func TestFinalStandings_WhenSeatsAreOutOfOrder_ShouldPlaceThemByScore(t *testing.T) {
	standings := finalStandings([tile.MaxSeats]int{28100, 11000, 42300, 18600}, 0, seat(t, 0), play.EndLength, rules.Tenhou4P(), tile.FourPlayer)
	if want := [tile.MaxSeats]int{2, 4, 1, 3}; standings.Placements != want {
		t.Errorf("placements = %v, want %v", standings.Placements, want)
	}

	if want := [tile.MaxSeats]int{81, -390, 523, -214}; standings.Points != want {
		t.Errorf("points = %v, want %v", standings.Points, want)
	}
}

func TestFinalStandings_WhenRiichiSticksAreLeft_ShouldGiveThemToTheTopPlayer(t *testing.T) {
	standings := finalStandings([tile.MaxSeats]int{30000, 25000, 22000, 23000}, 2, seat(t, 0), play.EndTobi, rules.Tenhou4P(), tile.FourPlayer)
	if want := [tile.MaxSeats]int{32000, 25000, 22000, 23000}; standings.Scores != want {
		t.Errorf("scores = %v, want %v", standings.Scores, want)
	}

	if want := [tile.MaxSeats]int{1, 2, 4, 3}; standings.Placements != want {
		t.Errorf("placements = %v, want %v", standings.Placements, want)
	}
}

func TestFinalStandings_WhenTheRulesetLosesLeftoverRiichiSticks_ShouldGiveThemToNobody(t *testing.T) {
	losing := rules.Tenhou4P()
	losing.LeftoverRiichiSticksToFirst = false

	standings := finalStandings([tile.MaxSeats]int{30000, 25000, 22000, 23000}, 2, seat(t, 0), play.EndTobi, losing, tile.FourPlayer)
	if want := [tile.MaxSeats]int{30000, 25000, 22000, 23000}; standings.Scores != want {
		t.Errorf("scores = %v, want %v", standings.Scores, want)
	}

	if want := [tile.MaxSeats]int{400, 50, -280, -170}; standings.Points != want {
		t.Errorf("points = %v, want %v", standings.Points, want)
	}
}

func TestFinalStandings_WhenScoresAreEqual_ShouldRankBySeatFromTheFirstDealer(t *testing.T) {
	equal := [tile.MaxSeats]int{25000, 25000, 25000, 25000}
	if got, want := finalStandings(equal, 0, seat(t, 0), play.EndLength, rules.Tenhou4P(), tile.FourPlayer).Placements, [tile.MaxSeats]int{1, 2, 3, 4}; got != want {
		t.Errorf("placements from seat 0 = %v, want %v", got, want)
	}

	if got, want := finalStandings(equal, 0, seat(t, 2), play.EndLength, rules.Tenhou4P(), tile.FourPlayer).Placements, [tile.MaxSeats]int{3, 4, 1, 2}; got != want {
		t.Errorf("placements from seat 2 = %v, want %v", got, want)
	}
}

func TestPlacementOrder_WhenScoresTie_ShouldPlaceTheSeatNearerAfterTheFirstDealerFirst(t *testing.T) {
	cases := []struct {
		name        string
		scores      [tile.MaxSeats]int
		firstDealer int
		want        [tile.MaxSeats]int
	}{
		{name: "first dealer seat 3", scores: [tile.MaxSeats]int{25000, 30000, 25000, 25000}, firstDealer: 3, want: [tile.MaxSeats]int{1, 3, 0, 2}},
		{name: "first dealer seat 1", scores: [tile.MaxSeats]int{24000, 24000, 26000, 26000}, firstDealer: 1, want: [tile.MaxSeats]int{2, 3, 1, 0}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			order := placementOrder(tc.scores, seat(t, tc.firstDealer), tile.FourPlayer)
			var got [tile.MaxSeats]int
			for place, placed := range order {
				got[place] = placed.Index()
			}

			if got != tc.want {
				t.Errorf("placementOrder(%v, %d) = %v, want %v", tc.scores, tc.firstDealer, got, tc.want)
			}
		})
	}
}
