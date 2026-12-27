package hand

import (
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/internal/shanten"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
)

const (
	thirteenOrphans = 13
	noSuit          = -1
)

func ClosedWaits(closed tile.Counts) tile.Kinds {
	total := closed.Total()
	if total > tile.MaxConcealedTiles || total%setTiles != 1 {
		return tile.Kinds{}
	}

	waits := setsAndPairWaits(closed.Array())
	if total == tile.MaxConcealedTiles-1 {
		waits = waits.Union(sevenPairsWaits(closed)).Union(thirteenOrphansWaits(closed))
	}

	return waits
}

func Waits(closed, melded tile.Counts) tile.Kinds {
	waits := ClosedWaits(closed)
	if waits.IsEmpty() {
		return waits
	}

	closedCounts, meldedCounts := closed.Array(), melded.Array()
	for kind := range waits.All() {
		if closedCounts[kind]+meldedCounts[kind] >= tile.CopiesPerKind {
			waits = waits.Without(kind)
		}
	}

	return waits
}

// IsTenpai reports whether a closed part of 3n+1 tiles with the player's own melded tiles is
// formally tenpai: its Waits are not empty.
func IsTenpai(closed, melded tile.Counts) bool {
	return !Waits(closed, melded).IsEmpty()
}

func TenpaiDiscards(closed, melded tile.Counts) tile.Kinds {
	if closed.Total()%setTiles != 2 || isOneShantenOrWorse(closed) {
		return tile.Kinds{}
	}

	var discards tile.Kinds
	for kind := range closed.AtLeast(1).All() {
		rest, _ := closed.WithoutOne(kind)
		if IsTenpai(rest, melded) {
			discards = discards.With(kind)
		}
	}

	return discards
}

func isOneShantenOrWorse(closed tile.Counts) bool {
	lowest, err := shanten.Lowest(closed)
	return err == nil && lowest >= 1
}

func setsAndPairWaits(counts [tile.KindCount]uint8) tile.Kinds {
	honors, ok := honorGroupsOf(counts)
	if !ok {
		return tile.Kinds{}
	}

	suits := suitsOf(counts)
	remainders := suitRemainders(suits)
	singles, pairs := honors.singles.Len(), honors.pairs.Len()
	for _, remainder := range remainders {
		switch remainder {
		case 1:
			singles++
		case 2:
			pairs++
		}
	}

	isOneTileShort := (singles == 1 && pairs == 0) || (singles == 0 && pairs == 2)
	if !isOneTileShort {
		return tile.Kinds{}
	}

	var waits tile.Kinds
	for i, start := range tile.SuitStarts() {
		if remainders[i] != 0 && areOtherSuitsComplete(suits, remainders, i) {
			waits = waits.Union(suitWaits(suits[i], start, remainders[i]))
		}
	}

	unfinishedHonors := honors.singles.Union(honors.pairs)
	if !unfinishedHonors.IsEmpty() && areOtherSuitsComplete(suits, remainders, noSuit) {
		waits = waits.Union(unfinishedHonors)
	}

	return waits
}

type honorGroups struct {
	singles tile.Kinds
	pairs   tile.Kinds
}

func honorGroupsOf(counts [tile.KindCount]uint8) (honorGroups, bool) {
	var groups honorGroups
	for i, count := range counts[tile.HonorStart:] {
		kind := tile.HonorStart + tile.Kind(i)
		switch count {
		case 1:
			groups.singles = groups.singles.With(kind)
		case 2:
			groups.pairs = groups.pairs.With(kind)
		case tile.CopiesPerKind:
			return groups, false
		}
	}

	return groups, true
}

func areOtherSuitsComplete(suits [3]suitCounts, remainders [3]int, unfinished int) bool {
	for i, suit := range suits {
		if i != unfinished && !isSuitComplete(suit, remainders[i]) {
			return false
		}
	}

	return true
}

func suitWaits(suit suitCounts, start tile.Kind, remainder int) tile.Kinds {
	var waits tile.Kinds
	for rank, count := range suit {
		if count >= tile.CopiesPerKind {
			continue
		}

		completed := suit
		completed[rank]++
		if isSuitComplete(completed, (remainder+1)%setTiles) {
			waits = waits.With(start + tile.Kind(rank))
		}
	}

	return waits
}

func sevenPairsWaits(closed tile.Counts) tile.Kinds {
	held, paired := closed.AtLeast(1), closed.AtLeast(2)
	if held.Len() != sevenPairs || paired.Len() != sevenPairs-1 {
		return tile.Kinds{}
	}

	return held.Difference(paired)
}

func thirteenOrphansWaits(closed tile.Counts) tile.Kinds {
	orphans := tile.KindsFromBits(tile.TerminalOrHonorMask)
	missing := orphans.Difference(closed.AtLeast(1))
	unpaired := orphans.Difference(closed.AtLeast(2))
	paired := thirteenOrphans - unpaired.Len()

	switch {
	case missing.IsEmpty():
		return orphans
	case missing.Len() == 1 && paired == 1:
		return missing
	default:
		return tile.Kinds{}
	}
}
