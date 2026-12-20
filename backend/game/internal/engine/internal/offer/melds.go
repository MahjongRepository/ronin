package offer

import (
	"slices"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine/internal/meld"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/internal/rules"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
)

const OpenKanHandTiles = 3

const (
	ponHandTiles    = 2
	lastSuitValue   = 8
	maxChiShapes    = 3
	maxLooksPerKind = 2
	maxChiOptions   = maxChiShapes * maxLooksPerKind * maxLooksPerKind
	maxKuikaeKinds  = 2
)

// checkedMeldOffers returns MeldOffers for a hand given from outside the engine; a
// meld.DuplicateTileError for the first tile id held twice in hand.
func checkedMeldOffers(
	hand []tile.TileID, inRiichi bool, seat, from tile.Seat, discard tile.TileID,
	kans [tile.MaxSeats]int, liveTiles int, ruleset play.Ruleset,
) ([]play.Action, error) {
	if err := meld.CheckHandInput(hand, nil); err != nil {
		return nil, err
	}

	return MeldOffers(hand, inRiichi, seat, from, discard, kans, liveTiles, ruleset), nil
}

func MeldOffers(
	hand []tile.TileID, inRiichi bool, seat, from tile.Seat, discard tile.TileID,
	kans [tile.MaxSeats]int, liveTiles int, ruleset play.Ruleset,
) []play.Action {
	if seat == from || liveTiles == 0 || IsFourKans(kans, ruleset) {
		return nil
	}

	openKan := holdsOpenKan(hand, inRiichi, discard) && mayAddKan(kans, liveTiles)
	settings := rules.Of(ruleset)
	aka := settings.AkaDora
	pons := ponOptions(hand, inRiichi, discard, aka)

	var chiBuffer [maxChiOptions][2]tile.TileID
	chis := chiBuffer[:0]
	if settings.Chi && ruleset.Table().Kamicha(seat) == from {
		chis = appendChiOptions(chis, hand, inRiichi, discard, aka)
	}

	count := len(pons) + len(chis)
	if openKan {
		count++
	}

	if count == 0 {
		return nil
	}

	offers := make([]play.Action, 0, count)
	if openKan {
		offers = append(offers, play.KanAction(play.KanOpen, discard))
	}

	for _, pair := range pons {
		offers = append(offers, play.PonAction(pair))
	}

	for _, pair := range chis {
		offers = append(offers, play.ChiAction(pair))
	}

	return offers
}

func ponOptions(hand []tile.TileID, inRiichi bool, discard tile.TileID, aka tile.AkaDora) [][2]tile.TileID {
	if inRiichi {
		return nil
	}

	var red, plain []tile.TileID
	for held := range tile.HeldCopies(hand, discard.Kind()) {
		if isRed(held, aka) {
			red = append(red, held)
		} else {
			plain = append(plain, held)
		}
	}

	var options [][2]tile.TileID
	if len(red) > 0 && len(plain) > 0 {
		options = append(options, [2]tile.TileID{red[0], plain[0]})
	}

	if len(plain) >= ponHandTiles {
		options = append(options, [2]tile.TileID{plain[0], plain[1]})
	}

	return options
}

func holdsOpenKan(hand []tile.TileID, inRiichi bool, discard tile.TileID) bool {
	return !inRiichi && heldCount(hand, discard.Kind()) >= OpenKanHandTiles
}

func heldCount(hand []tile.TileID, kind tile.Kind) int {
	count := 0
	for range tile.HeldCopies(hand, kind) {
		count++
	}

	return count
}

func chiOptions(hand []tile.TileID, inRiichi bool, discard tile.TileID, aka tile.AkaDora) [][2]tile.TileID {
	return appendChiOptions(nil, hand, inRiichi, discard, aka)
}

func appendChiOptions(
	options [][2]tile.TileID, hand []tile.TileID, inRiichi bool, discard tile.TileID, aka tile.AkaDora,
) [][2]tile.TileID {
	kind := discard.Kind()
	if inRiichi || kind.IsHonor() {
		return options
	}

	value := kind.Simplify()
	var shapeKinds [maxChiShapes][2]tile.Kind
	shapes := shapeKinds[:0]
	if value+2 <= lastSuitValue {
		shapes = append(shapes, [2]tile.Kind{kind + 1, kind + 2})
	}

	if value >= 1 && value < lastSuitValue {
		shapes = append(shapes, [2]tile.Kind{kind - 1, kind + 1})
	}

	if value >= 2 {
		shapes = append(shapes, [2]tile.Kind{kind - 2, kind - 1})
	}

	for _, shape := range shapes {
		var lowLooks, highLooks [maxLooksPerKind]tile.TileID
		highs := appendLooks(highLooks[:0], hand, shape[1], aka)
		for _, low := range appendLooks(lowLooks[:0], hand, shape[0], aka) {
			for _, high := range highs {
				pair := [2]tile.TileID{low, high}
				if leavesLegalDiscard(hand, discard, pair) {
					options = append(options, pair)
				}
			}
		}
	}

	return options
}

func appendLooks(found, hand []tile.TileID, kind tile.Kind, aka tile.AkaDora) []tile.TileID {
	for held := range tile.HeldCopies(hand, kind) {
		seen := slices.ContainsFunc(found, func(look tile.TileID) bool { return isRed(look, aka) == isRed(held, aka) })
		if !seen {
			found = append(found, held)
		}
	}

	return found
}

func leavesLegalDiscard(hand []tile.TileID, discard tile.TileID, pair [2]tile.TileID) bool {
	var kinds [maxKuikaeKinds]tile.Kind
	kuikae := appendChiKuikaeKinds(kinds[:0], discard.Kind(), pair)
	for _, held := range hand {
		if !slices.Contains(pair[:], held) && !slices.Contains(kuikae, held.Kind()) {
			return true
		}
	}

	return false
}

// KuikaeKinds returns the kinds kuikae forbids right after calling discard: its kind, after a chi
// on an end also the kind past the other end; none after an open kan.
func KuikaeKinds(discard tile.TileID, call play.MeldCall) []tile.Kind {
	called := discard.Kind()
	var pair [2]tile.TileID
	switch c := call.(type) {
	case play.OpenKanCall:
		return nil
	case play.PonCall:
		return []tile.Kind{called}
	case play.ChiCall:
		pair = c.Held
	}

	return appendChiKuikaeKinds(nil, called, pair)
}

func appendChiKuikaeKinds(kinds []tile.Kind, called tile.Kind, pair [2]tile.TileID) []tile.Kind {
	kinds = append(kinds, called)
	low, high := pair[0].Kind(), pair[1].Kind()
	lowest, highest := min(low, high, called), max(low, high, called)
	switch {
	case called == lowest && highest.Simplify() < lastSuitValue:
		kinds = append(kinds, highest+1)
	case called == highest && lowest.Simplify() > 0:
		kinds = append(kinds, lowest-1)
	}

	return kinds
}

func paoSeat(melds []play.MeldView, calledKind tile.Kind, discarder tile.Seat) play.Option[tile.Seat] {
	dragons, winds := tile.DragonKinds(), tile.WindKinds()
	var set []tile.Kind
	switch {
	case slices.Contains(dragons[:], calledKind):
		set = dragons[:]
	case slices.Contains(winds[:], calledKind):
		set = winds[:]
	default:
		return play.Option[tile.Seat]{}
	}

	heldSets := 0
	for _, view := range melds {
		if len(view.Tiles) > 0 && slices.Contains(set, view.Tiles[0].Kind()) {
			heldSets++
		}
	}

	if heldSets != len(set)-1 {
		return play.Option[tile.Seat]{}
	}

	return play.Some(discarder)
}

func PaoOfMeld(earlier []play.MeldView, view play.MeldView) play.Option[tile.Seat] {
	isPonOrOpenKan := view.Kind == play.MeldPon || view.Kind == play.MeldOpenKan
	if !view.From.OK || !isPonOrOpenKan || len(view.Tiles) == 0 {
		return play.Option[tile.Seat]{}
	}

	return paoSeat(earlier, view.Tiles[0].Kind(), view.From.Value)
}

// NewMeldView returns the meld a call makes from the called tile and the hand tiles it takes,
// its tiles sorted by id.
func NewMeldView(kind play.MeldKind, called tile.TileID, taken []tile.TileID, from tile.Seat) play.MeldView {
	tiles := append(slices.Clone(taken), called)
	slices.SortFunc(tiles, tile.TileID.Compare)
	return play.MeldView{Kind: kind, Tiles: tiles, Called: play.Some(called), From: play.Some(from)}
}
