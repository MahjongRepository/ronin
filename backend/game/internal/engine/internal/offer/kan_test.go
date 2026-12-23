package offer_test

import (
	"slices"
	"testing"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine/internal/offer"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
)

func TestKanOffers_WhenTwoQuadsAreHeld_ShouldNameTheFirstCopyOfEachInHandOrder(t *testing.T) {
	hand := concat(copies(t, 0, "2222m1111m"), copies(t, 0, "12345p"))

	got := offer.KanOffers(hand, nil, hand[0], false, [4]int{}, 10)

	want := []play.Action{play.KanAction(play.KanClosed, hand[0]), play.KanAction(play.KanClosed, hand[4])}
	if !slices.Equal(got, want) {
		t.Errorf("KanOffers = %v, want %v", got, want)
	}
}

func TestIsFourKans_WhenOneSeatHoldsAllFour_ShouldBeFalseUntilASecondSeatHoldsOne(t *testing.T) {
	var melds [tile.MaxSeats][]play.MeldView
	melds[0] = []play.MeldView{
		closedKan(t, "1111s"), closedKan(t, "2222s"), closedKan(t, "3333s"), closedKan(t, "4444s"),
	}

	oneSeat := offer.KansBySeat(melds)
	melds[1] = melds[0][3:]
	melds[0] = melds[0][:3]
	twoSeats := offer.KansBySeat(melds)

	if offer.IsFourKans(oneSeat, play.RulesetTenhou4P) || offer.MayAddKan(oneSeat, 10) {
		t.Errorf("IsFourKans, MayAddKan(%v) = %t, %t, want false, false",
			oneSeat, offer.IsFourKans(oneSeat, play.RulesetTenhou4P), offer.MayAddKan(oneSeat, 10))
	}

	if !offer.IsFourKans(twoSeats, play.RulesetTenhou4P) {
		t.Errorf("IsFourKans(%v) = false, want true", twoSeats)
	}
}

func TestKanOffers_WhenAClosedKanAndAPonsFourthCopyAreHeld_ShouldListTheClosedKanThenTheAddedKan(t *testing.T) {
	hand := concat(copies(t, 0, "1111m"), copies(t, 3, "5p"), copies(t, 0, "23s"))
	melds := []play.MeldView{
		calledMeld(t, play.MeldChi, 0, "789s", seat(t, 0)),
		calledMeld(t, play.MeldPon, 0, "555p", seat(t, 1)),
	}

	got, err := offer.CheckedKanOffers(hand, melds, hand[0], false, [4]int{1, 0, 0, 0}, 10)
	if err != nil {
		t.Fatalf("CheckedKanOffers error = %v", err)
	}

	want := []play.Action{play.KanAction(play.KanClosed, hand[0]), play.KanAction(play.KanAdded, hand[4])}
	if !slices.Equal(got, want) {
		t.Errorf("KanOffers = %v, want %v", got, want)
	}
}

func TestKanOffers_WhenInRiichi_ShouldKeepOnlyTheDrawnClosedKan(t *testing.T) {
	hand := copies(t, 0, "1111m78m234p567s99s")

	drewTheFourth := offer.KanOffers(hand, nil, hand[3], true, [4]int{}, 10)
	drewAnother := offer.KanOffers(hand, nil, hand[4], true, [4]int{}, 10)

	if want := []play.Action{play.KanAction(play.KanClosed, hand[0])}; !slices.Equal(drewTheFourth, want) {
		t.Errorf("KanOffers on the drawn fourth copy = %v, want %v", drewTheFourth, want)
	}

	if len(drewAnother) != 0 {
		t.Errorf("KanOffers on another draw = %v, want none", drewAnother)
	}
}

func TestKanOffers_WhenInRiichiAndTheKanKeepsTheWaits_ShouldOfferItOnlyWhenStructureAndYakuStay(t *testing.T) {
	tests := []struct {
		name    string
		hand    string
		melds   []play.MeldView
		offered bool
	}{
		{name: "the triplet also reads as sequences", hand: "3333m444555m11p23s"},
		{name: "the kan loses chuuren poutou", hand: "1111m2235678999m"},
		{name: "the kan loses chuuren poutou on one of four waits", hand: "9999m1112234567m"},
		{name: "a chinitsu hand without chuuren poutou", hand: "1111m2256777999m", offered: true},
		{name: "a third kan", hand: "1111m78m99s", melds: []play.MeldView{closedKan(t, "2222p"), closedKan(t, "5555s")}, offered: true},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			hand := copies(t, 0, tc.hand)
			var want []play.Action
			if tc.offered {
				want = []play.Action{play.KanAction(play.KanClosed, hand[0])}
			}

			if got := offer.KanOffers(hand, tc.melds, hand[3], true, [4]int{len(tc.melds)}, 10); !slices.Equal(got, want) {
				t.Errorf("KanOffers = %v, want %v", got, want)
			}
		})
	}
}

func TestKanOffers_WhenInRiichiAndTheKanChangesTheWaits_ShouldOfferNone(t *testing.T) {
	hand := copies(t, 0, "1111m2m456p789s123s")

	if got := offer.KanOffers(hand, nil, hand[3], true, [4]int{}, 10); len(got) != 0 {
		t.Errorf("KanOffers = %v, want none", got)
	}
}

func TestKanOffers_WhenInRiichi_ShouldOfferNoAddedKan(t *testing.T) {
	hand := concat(copies(t, 3, "5p"), copies(t, 0, "23s"))
	melds := []play.MeldView{calledMeld(t, play.MeldPon, 0, "555p", seat(t, 1))}

	if got := offer.KanOffers(hand, melds, hand[0], true, [4]int{1, 0, 0, 0}, 10); len(got) != 0 {
		t.Errorf("KanOffers = %v, want none", got)
	}
}

func TestKanOffers_WhenNoKanIsLeftToSpareOrNoLiveTile_ShouldOfferNone(t *testing.T) {
	hand := copies(t, 0, "1111m78m234p567s99s")

	if got := offer.KanOffers(hand, nil, hand[0], false, [4]int{2, 2, 0, 0}, 10); len(got) != 0 {
		t.Errorf("KanOffers at four kans = %v, want none", got)
	}

	if got := offer.KanOffers(hand, nil, hand[0], false, [4]int{}, 0); len(got) != 0 {
		t.Errorf("KanOffers on an empty wall = %v, want none", got)
	}

	lastLiveTile := offer.KanOffers(hand, nil, hand[0], false, [4]int{}, 1)
	if want := []play.Action{play.KanAction(play.KanClosed, hand[0])}; !slices.Equal(lastLiveTile, want) {
		t.Errorf("KanOffers on the last live tile = %v, want %v", lastLiveTile, want)
	}
}
