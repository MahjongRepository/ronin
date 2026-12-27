package shanten

import "github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"

const Complete = -1

const (
	tilesPerSet  = 3
	fullHandSets = 4
	sevenPairs   = 7
	kokushiKinds = 13
)

type manTiles bool

const (
	everyMan        manTiles = false
	terminalManOnly manTiles = true
)

func (m manTiles) numbers(man []uint8) groupNumbers {
	if m == terminalManOnly {
		return terminalManNumbers(man)
	}

	return suitNumbers(man)
}

func Lowest(c tile.Counts) (int, error) {
	return lowestOver(c, everyMan)
}

func Regular(c tile.Counts) (int, error) {
	return regularOver(c, everyMan)
}

func lowestOver(c tile.Counts, man manTiles) (int, error) {
	sets, err := setsOf(c)
	if err != nil {
		return 0, err
	}

	lowest := replacementNumber(c.Array(), man, sets) - 1
	if sets >= fullHandSets {
		held, paired := c.AtLeast(1), c.AtLeast(2)
		lowest = min(lowest, chiitoitsu(held, paired), kokushi(held, paired))
	}

	return lowest, nil
}

func regularOver(c tile.Counts, man manTiles) (int, error) {
	sets, err := setsOf(c)
	if err != nil {
		return 0, err
	}

	return replacementNumber(c.Array(), man, sets) - 1, nil
}

func setsOf(c tile.Counts) (int, error) {
	total := c.Total()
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
	return chiitoitsu(c.AtLeast(1), c.AtLeast(2))
}

func chiitoitsu(held, paired tile.Kinds) int {
	return sevenPairs - 1 - paired.Len() + max(0, sevenPairs-held.Len())
}

// Kokushi returns the shanten of the kokushi (thirteen orphans) shape, for a hand of any size.
func Kokushi(c tile.Counts) int {
	return kokushi(c.AtLeast(1), c.AtLeast(2))
}

func kokushi(held, paired tile.Kinds) int {
	unique := tile.KindsFromBits(held.Bits() & tile.TerminalOrHonorMask).Len()
	pair := 0
	if paired.Bits()&tile.TerminalOrHonorMask != 0 {
		pair = 1
	}

	return kokushiKinds - unique - pair
}
