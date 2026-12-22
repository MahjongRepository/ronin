package shanten

import "github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"

const Complete = -1

const (
	tilesPerSet  = 3
	fullHandSets = 4
	sevenPairs   = 7
	kokushiKinds = 13
)

func Lowest(c tile.Counts) (int, error) {
	return lowestOver(c, standardReplacementNumber)
}

func Regular(c tile.Counts) (int, error) {
	return regularOver(c, standardReplacementNumber)
}

type replacementNumberFunc func(counts [tile.KindCount]uint8, sets int) int

func lowestOver(c tile.Counts, replacementNumber replacementNumberFunc) (int, error) {
	sets, err := setsOf(c)
	if err != nil {
		return 0, err
	}

	lowest := replacementNumber(c.Array(), sets) - 1
	if sets >= fullHandSets {
		lowest = min(lowest, Chiitoitsu(c), Kokushi(c))
	}

	return lowest, nil
}

func regularOver(c tile.Counts, replacementNumber replacementNumberFunc) (int, error) {
	sets, err := setsOf(c)
	if err != nil {
		return 0, err
	}

	return replacementNumber(c.Array(), sets) - 1, nil
}

func setsOf(c tile.Counts) (int, error) {
	total := 0
	for _, count := range c.Array() {
		total += int(count)
	}

	if total > tile.MaxConcealedTiles {
		return 0, tile.TooManyTilesError{Count: total}
	}

	if total%tilesPerSet == 0 {
		return 0, tile.InvalidTileCountError{Count: total}
	}

	return total / tilesPerSet, nil
}

// Chiitoitsu returns the shanten of the chiitoitsu (seven pairs) shape, for a hand of any size.
func Chiitoitsu(c tile.Counts) int {
	pairs, kinds := 0, 0
	for _, count := range c.Array() {
		if count >= 2 {
			pairs++
		}

		if count >= 1 {
			kinds++
		}
	}

	return sevenPairs - 1 - pairs + max(0, sevenPairs-kinds)
}

// Kokushi returns the shanten of the kokushi (thirteen orphans) shape, for a hand of any size.
func Kokushi(c tile.Counts) int {
	counts := c.Array()
	unique, pair := 0, 0
	for _, kind := range tile.TerminalAndHonorKinds() {
		if counts[kind] >= 1 {
			unique++
		}

		if counts[kind] >= 2 {
			pair = 1
		}
	}

	return kokushiKinds - unique - pair
}
