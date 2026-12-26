package offer_test

import (
	"slices"
	"testing"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine/internal/offer"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
)

func tenpaiOnOneAndNineManAfterDrawingEast(t *testing.T) []tile.TileID {
	t.Helper()
	return concat(copies(t, 0, "1123456788899m"), copies(t, 0, "1z"))
}

func offersRiichi(t *testing.T, hand []tile.TileID, melds []play.MeldView, score, liveTiles int) bool {
	t.Helper()
	discards, err := offer.CheckedRiichiDiscards(hand, melds, false, score, liveTiles)
	if err != nil {
		t.Fatalf("CheckedRiichiDiscards error = %v", err)
	}

	return len(discards) > 0
}

func TestRiichiDiscards_WhenBelowTheRiichiCost_ShouldOfferNone(t *testing.T) {
	hand := tenpaiOnOneAndNineManAfterDrawingEast(t)

	if offersRiichi(t, hand, nil, 999, 70) {
		t.Error("riichi offered at 999 points, want none")
	}

	if !offersRiichi(t, hand, nil, 1000, 70) {
		t.Error("riichi not offered at 1000 points, want offered")
	}

	for _, ruleset := range []play.Ruleset{play.RulesetRRC4P, play.RulesetRonin4P.With(play.VariationNoTobi)} {
		if len(offer.RiichiDiscards(hand, nil, false, -500, 70, ruleset)) == 0 {
			t.Errorf("riichi not offered at -500 points under ruleset %d, which has no tobi, want offered", ruleset)
		}
	}
}

func TestRiichiDiscards_WhenFewerThanFourLiveTiles_ShouldOfferNone(t *testing.T) {
	hand := tenpaiOnOneAndNineManAfterDrawingEast(t)

	if offersRiichi(t, hand, nil, 25000, 3) {
		t.Error("riichi offered with 3 live tiles, want none")
	}

	if !offersRiichi(t, hand, nil, 25000, 4) {
		t.Error("riichi not offered with 4 live tiles, want offered")
	}
}

func TestRiichiDiscards_WhenBesideAClosedKanOrAnOpenMeld_ShouldOfferOnlyBesideTheClosedKan(t *testing.T) {
	hand := concat(copies(t, 0, "1123456788m"), copies(t, 0, "1z"))

	got := offer.RiichiDiscards(hand, []play.MeldView{closedKan(t, "9999m")}, false, 25000, 70, play.RulesetTenhou4P)

	if want := copies(t, 0, "1z"); !slices.Equal(got, want) {
		t.Errorf("RiichiDiscards beside a closed kan = %v, want %v", got, want)
	}

	if offersRiichi(t, hand, []play.MeldView{calledMeld(t, play.MeldPon, 0, "999m", seat(t, 1))}, 25000, 70) {
		t.Error("riichi offered beside a pon, want none")
	}
}

func TestRiichiDiscards_WhenTheDrawnHandIsComplete_ShouldOfferEveryDiscard(t *testing.T) {
	hand := concat(copies(t, 0, "1123456788899m"), copies(t, 3, "9m"))

	if got := offer.RiichiDiscards(hand, nil, false, 25000, 70, play.RulesetTenhou4P); !slices.Equal(got, hand) {
		t.Errorf("RiichiDiscards = %v, want %v", got, hand)
	}
}

func TestRiichiDiscards_ShouldListOnlyTheTenpaiKeepingTilesInHandOrder(t *testing.T) {
	hand := concat(copies(t, 0, "123456789m1p"), copies(t, 1, "1p"), copies(t, 0, "23p9s"))

	got := offer.RiichiDiscards(hand, nil, false, 25000, 70, play.RulesetTenhou4P)
	if want := concat(copies(t, 0, "1p"), copies(t, 1, "1p"), copies(t, 0, "9s")); !slices.Equal(got, want) {
		t.Errorf("RiichiDiscards = %v, want %v", got, want)
	}
}
