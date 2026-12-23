package offer_test

import (
	"errors"
	"slices"
	"strings"
	"testing"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine/internal/meld"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/internal/offer"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/internal/score"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
)

func TestTsumoScoreChanges_ShouldChargeEachSeatItsShareAndHonba(t *testing.T) {
	payment := play.TsumoPayment{Dealer: 2000, NonDealer: 1000}

	got := offer.TsumoScoreChanges(seat(t, 1), seat(t, 0), payment, 1, 0, play.Option[tile.Seat]{}, play.RulesetTenhou4P)

	if want := [4]int{-2100, 4300, -1100, -1100}; got != want {
		t.Errorf("TsumoScoreChanges = %v, want %v", got, want)
	}
}

func TestTsumoScoreChanges_ShouldGiveTheRiichiSticksToTheWinner(t *testing.T) {
	payment := play.DealerTsumoPayment{NonDealer: 6000}

	got := offer.TsumoScoreChanges(seat(t, 0), seat(t, 0), payment, 1, 2, play.Option[tile.Seat]{}, play.RulesetTenhou4P)

	if want := [4]int{20300, -6100, -6100, -6100}; got != want {
		t.Errorf("TsumoScoreChanges = %v, want %v", got, want)
	}
}

func TestTsumoScoreChanges_WhenALiableSeat_ShouldChargeItEveryShareAndTheWholeHonba(t *testing.T) {
	payment := play.TsumoPayment{Dealer: 16000, NonDealer: 8000}

	got := offer.TsumoScoreChanges(seat(t, 1), seat(t, 0), payment, 1, 1, play.Some(seat(t, 2)), play.RulesetTenhou4P)
	if want := [4]int{0, 33300, -32300, 0}; got != want {
		t.Errorf("TsumoScoreChanges = %v, want %v", got, want)
	}
}

func TestTsumoScoreChanges_WhenThePaymentDoesNotFitTheWinner_ShouldPanicWithAnEngineFault(t *testing.T) {
	tests := []struct {
		name    string
		winner  tile.Seat
		payment play.Payment
		named   string
	}{
		{
			name:    "dealer's payment to a non-dealer",
			winner:  seat(t, 1),
			payment: play.DealerTsumoPayment{NonDealer: 2000},
			named:   "play.DealerTsumoPayment",
		},
		{
			name:    "non-dealer's payment to the dealer",
			winner:  seat(t, 0),
			payment: play.TsumoPayment{Dealer: 2000, NonDealer: 1000},
			named:   "play.TsumoPayment",
		},
		{name: "ron payment", winner: seat(t, 1), payment: play.RonPayment{Discarder: 8000}, named: "play.RonPayment"},
	}
	for _, c := range tests {
		t.Run(c.name, func(t *testing.T) {
			fault := faultOf(t, func() {
				offer.TsumoScoreChanges(c.winner, seat(t, 0), c.payment, 1, 0, play.Option[tile.Seat]{}, play.RulesetTenhou4P)
			})

			if want := (offer.MisfitPaymentError{Payment: c.payment}); !errors.Is(fault, want) {
				t.Errorf("TsumoScoreChanges fault = %v, want %v", fault, want)
			}

			if !strings.Contains(fault.Error(), c.named) {
				t.Errorf("TsumoScoreChanges fault text = %q, want it to name %s", fault.Error(), c.named)
			}
		})
	}
}

func TestRonScoreChanges_ShouldChargeTheDiscarderAndGiveTheTableOnlyWhenTaken(t *testing.T) {
	payment := play.RonPayment{Discarder: 8000}

	taken := offer.RonScoreChanges(seat(t, 2), seat(t, 1), payment, 2, 2, play.Option[tile.Seat]{}, play.RulesetTenhou4P)
	left := offer.RonScoreChanges(seat(t, 2), seat(t, 1), payment, 0, 0, play.Option[tile.Seat]{}, play.RulesetTenhou4P)

	if want := [4]int{0, -8600, 10600, 0}; taken != want {
		t.Errorf("RonScoreChanges taking the table = %v, want %v", taken, want)
	}

	if want := [4]int{0, -8000, 8000, 0}; left != want {
		t.Errorf("RonScoreChanges leaving the table = %v, want %v", left, want)
	}
}

func TestRonScoreChanges_WhenALiableSeat_ShouldSplitTheHandWithItAndChargeItTheHonba(t *testing.T) {
	payment := play.RonPayment{Discarder: 32000}

	liableBeside := offer.RonScoreChanges(seat(t, 1), seat(t, 2), payment, 1, 0, play.Some(seat(t, 3)), play.RulesetTenhou4P)
	liableDiscarder := offer.RonScoreChanges(seat(t, 1), seat(t, 3), payment, 1, 0, play.Some(seat(t, 3)), play.RulesetTenhou4P)

	if want := [4]int{0, 32300, -16000, -16300}; liableBeside != want {
		t.Errorf("RonScoreChanges with another liable seat = %v, want %v", liableBeside, want)
	}

	if want := [4]int{0, 32300, 0, -32300}; liableDiscarder != want {
		t.Errorf("RonScoreChanges with the discarder liable = %v, want %v", liableDiscarder, want)
	}

	discarderPaysHonba := offer.RonScoreChanges(seat(t, 1), seat(t, 2), payment, 1, 0, play.Some(seat(t, 3)), play.RulesetRRC4P)
	if want := [4]int{0, 32300, -16300, -16000}; discarderPaysHonba != want {
		t.Errorf("RonScoreChanges with the discarder paying the honba = %v, want %v", discarderPaysHonba, want)
	}
}

func TestRonStickShares_ShouldGiveTheNearestWinnerEveryStickOrEachWinnerTheHonbaAndItsOwnStick(t *testing.T) {
	inRiichi := []bool{true, false, true}
	tests := []struct {
		name    string
		ruleset play.Ruleset
		want    []offer.StickShare
	}{
		{name: "nearest takes all", ruleset: play.RulesetTenhou4P, want: []offer.StickShare{{Honba: 2, RiichiSticks: 5}, {}, {}}},
		{
			name:    "each winner",
			ruleset: play.RulesetRRC4P,
			want:    []offer.StickShare{{Honba: 2, RiichiSticks: 4}, {Honba: 2}, {Honba: 2, RiichiSticks: 1}},
		},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			if got := offer.RonStickShares(inRiichi, 2, 5, tc.ruleset); !slices.Equal(got, tc.want) {
				t.Errorf("RonStickShares = %v, want %v", got, tc.want)
			}
		})
	}
}

func TestCompletes_WhenTheTileCompletesOrAKindIsHeldFiveTimes_ShouldReportOnlyTheCompleteHand(t *testing.T) {
	hand := copies(t, 0, "234567m234p55s67s")
	fiveOnes := concat(copies(t, 0, "1111m"), copies(t, 0, "23m456p789s99s"))

	if !offer.Completes(hand, copyOf(t, 1, "8s")) {
		t.Error("Completes on the wait = false, want true")
	}

	if offer.Completes(hand, copyOf(t, 1, "1m")) {
		t.Error("Completes off the waits = true, want false")
	}

	if offer.Completes(fiveOnes, fiveOnes[0]) {
		t.Error("Completes with a fifth copy = true, want false")
	}
}

func TestHandValue_WhenAMeldDoesNotFitItsKind_ShouldReportTheMisfitMeld(t *testing.T) {
	concealed := copies(t, 0, "234567m234p5s")
	melds := []play.MeldView{
		calledMeld(t, play.MeldPon, 0, "888s", seat(t, 1)),
		{Kind: play.MeldChi, Tiles: copies(t, 0, "135s")},
	}

	_, err := offer.HandValue(concealed, copyOf(t, 1, "5s"), offer.Scoring{Ruleset: play.RulesetTenhou4P, Situation: ronSituation(), Melds: melds})

	if want := (meld.MisfitMeldError{Index: 1}); !errors.Is(err, want) {
		t.Errorf("HandValue error = %v, want %v", err, want)
	}
}

func closedHandWaitingOnNineMan(t *testing.T) []tile.TileID {
	t.Helper()
	return copies(t, 1, "9m123456p234789s")
}

func TestOfferedValue_WhenANorthSetAsideGaveTheReplacement_ShouldScoreRinshanWithoutAKan(t *testing.T) {
	situation := offer.BaseSituation(score.WinRinshan, tile.South, tile.East, play.Option[play.Riichi]{})
	scoring := offer.Scoring{Ruleset: play.RulesetTenhou3P, Situation: situation, NorthsSetAside: 1}

	got, ok := offer.OfferedValue(closedHandWaitingOnNineMan(t), copyOf(t, 2, "9m"), scoring)

	wantYaku := []score.Yaku{{ID: play.YakuTsumo, Han: 1}, {ID: play.YakuRinshan, Han: 1}}
	if !ok || !slices.Equal(got.Yaku, wantYaku) || got.Dora != (play.DoraCount{NorthDora: 1}) {
		t.Errorf("OfferedValue = yaku %v, dora %+v, %v, want %v with one North dora", got.Yaku, got.Dora, ok, wantYaku)
	}
}

func TestOfferedValue_WhenTheHandHasOnlyNorthsSetAside_ShouldOfferNoWin(t *testing.T) {
	scoring := offer.Scoring{Ruleset: play.RulesetTenhou3P, Situation: ronSituation(), NorthsSetAside: 2}

	if got, ok := offer.OfferedValue(closedHandWaitingOnNineMan(t), copyOf(t, 2, "9m"), scoring); ok {
		t.Errorf("OfferedValue = %+v, want no win without a yaku", got)
	}
}

func TestSettledValue_WhenTheHandHasNoYaku_ShouldPanicWithAnEngineFault(t *testing.T) {
	concealed, melds := openNoYakuHand(t)
	scoring := offer.Scoring{Ruleset: play.RulesetTenhou4P, Situation: ronSituation(), Melds: melds}

	fault := faultOf(t, func() { offer.SettledValue(concealed, copyOf(t, 1, "1z"), scoring) })

	if !errors.Is(fault, score.NoYakuError{}) {
		t.Errorf("SettledValue fault = %v, want %v", fault, score.NoYakuError{})
	}
}

func TestRonWin_ShouldBeHouteiOnTheLastDiscardAndChankanOnAKansTile(t *testing.T) {
	tests := []struct {
		name      string
		source    play.CallSource
		liveTiles int
		want      score.Win
	}{
		{name: "discard with live tiles", source: play.SourceDiscard, liveTiles: 1, want: score.WinRon},
		{name: "discard on the last tile", source: play.SourceDiscard, liveTiles: 0, want: score.WinHoutei},
		{name: "added kan", source: play.SourceAddedKan, liveTiles: 0, want: score.WinChankan},
		{name: "closed kan with live tiles", source: play.SourceClosedKan, liveTiles: 1, want: score.WinChankan},
	}
	for _, c := range tests {
		t.Run(c.name, func(t *testing.T) {
			if got := offer.RonWin(c.source, c.liveTiles); got != c.want {
				t.Errorf("RonWin(%v, %d) = %v, want %v", c.source, c.liveTiles, got, c.want)
			}
		})
	}
}
