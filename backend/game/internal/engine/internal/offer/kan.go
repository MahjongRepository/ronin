package offer

import (
	"slices"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine/internal/hand"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/internal/meld"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/internal/rules"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/internal/score"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
)

const (
	maxKans               = 4
	minPlayersForKanAbort = 2
)

func isKan(view play.MeldView) bool {
	return view.Kind == play.MeldOpenKan || view.Kind == play.MeldAddedKan || view.Kind == play.MeldClosedKan
}

// KansBySeat returns the kans each seat declared in the round, from its melds.
func KansBySeat(melds [tile.MaxSeats][]play.MeldView) [tile.MaxSeats]int {
	var kans [tile.MaxSeats]int
	for seat, seatMelds := range melds {
		kans[seat] = kanCount(seatMelds)
	}

	return kans
}

// kanCount returns the kans among one seat's melds.
func kanCount(melds []play.MeldView) int {
	count := 0
	for _, view := range melds {
		if isKan(view) {
			count++
		}
	}

	return count
}

// mayAddKan reports whether one more kan may stand beside the kans of each seat: a live tile left
// for the dead wall to take and a rinshan tile left to draw.
func mayAddKan(kans [tile.MaxSeats]int, liveTiles int) bool {
	return liveTiles > 0 && totalKans(kans) < maxKans
}

func totalKans(kans [tile.MaxSeats]int) int {
	total := 0
	for _, count := range kans {
		total += min(count, maxKans)
	}

	return total
}

// IsFourKans reports whether four kans stand and more than one seat declared them.
func IsFourKans(kans [tile.MaxSeats]int, ruleset play.Ruleset) bool {
	declaring := 0
	for _, count := range kans {
		if count > 0 {
			declaring++
		}
	}

	return rules.Of(ruleset).AbortFourKans && totalKans(kans) >= maxKans && declaring >= minPlayersForKanAbort
}

func checkedKanOffers(
	hand []tile.TileID, melds []play.MeldView, drawn tile.TileID, inRiichi bool,
	kans [tile.MaxSeats]int, liveTiles int,
) ([]play.Action, error) {
	if err := meld.CheckHandInput(hand, melds); err != nil {
		return nil, err
	}

	return KanOffers(hand, melds, drawn, inRiichi, kans, liveTiles), nil
}

func KanOffers(
	hand []tile.TileID, melds []play.MeldView, drawn tile.TileID, inRiichi bool,
	kans [tile.MaxSeats]int, liveTiles int,
) []play.Action {
	if !mayAddKan(kans, liveTiles) {
		return nil
	}

	var offers []play.Action
	riichiDrawn := play.Option[tile.TileID]{Value: drawn, OK: inRiichi}
	for _, id := range closedKanTiles(hand, melds, riichiDrawn) {
		offers = append(offers, play.KanAction(play.KanClosed, id))
	}

	if inRiichi {
		return offers
	}

	for _, id := range addedKanTiles(hand, melds) {
		offers = append(offers, play.KanAction(play.KanAdded, id))
	}

	return offers
}

func closedKanTiles(hand []tile.TileID, melds []play.MeldView, riichiDrawn play.Option[tile.TileID]) []tile.TileID {
	var held [tile.KindCount]int
	for _, id := range hand {
		held[id.Kind()]++
	}

	var tiles []tile.TileID
	var seen tile.Kinds
	for _, id := range hand {
		kind := id.Kind()
		if seen.Contains(kind) || held[kind] < tile.CopiesPerKind {
			continue
		}

		seen = seen.With(kind)

		allowed := !riichiDrawn.OK || (riichiDrawn.Value.Kind() == kind && riichiKanKeepsHand(hand, melds, kind))
		if allowed {
			tiles = append(tiles, id)
		}
	}

	return tiles
}

func riichiKanKeepsHand(held []tile.TileID, melds []play.MeldView, kind tile.Kind) bool {
	melded := meldedTiles(melds)
	before, _ := countsOfDistinctIDs(held).WithoutOne(kind)
	after := slices.DeleteFunc(slices.Clone(held), func(id tile.TileID) bool { return id.Kind() == kind })
	meldedAfter := slices.AppendSeq(slices.Clone(melded), tile.HeldCopies(held, kind))

	waitsBefore := hand.Waits(before, countsOfDistinctIDs(melded))
	waitsAfter := hand.Waits(countsOfDistinctIDs(after), countsOfDistinctIDs(meldedAfter))
	if waitsBefore != waitsAfter {
		return false
	}

	return everyWinKeepsTripletAndYaku(before, waitsBefore, kind, len(melds) > 0)
}

func everyWinKeepsTripletAndYaku(before tile.Counts, waits tile.Kinds, kind tile.Kind, hasMelds bool) bool {
	triplet := hand.Set{Shape: hand.Triplet, Kind: kind}
	for wait := range waits.All() {
		counts := before.Array()
		counts[wait]++
		completed, err := tile.CountsFromArray(counts)
		if err != nil {
			panic(play.EngineFaultError{Err: err})
		}

		if !hasMelds && score.IsChuurenPoutou(completed) {
			return false
		}

		readings, err := hand.Divide(completed)
		if err != nil {
			panic(play.EngineFaultError{Err: err})
		}

		for reading := range readings.All() {
			sets, isSets := reading.SetsAndPair()
			if !isSets || !slices.Contains(sets.Sets(), triplet) {
				return false
			}
		}
	}

	return true
}

func addedKanTiles(hand []tile.TileID, melds []play.MeldView) []tile.TileID {
	var tiles []tile.TileID
	for _, view := range melds {
		if view.Kind != play.MeldPon || len(view.Tiles) == 0 {
			continue
		}

		if fourth := slices.Collect(tile.HeldCopies(hand, view.Tiles[0].Kind())); len(fourth) > 0 {
			tiles = append(tiles, fourth[0])
		}
	}

	return tiles
}
