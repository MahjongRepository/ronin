package shanten

import "github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"

const (
	oneMan  = 0
	nineMan = 8
)

func SanmaLowest(c tile.Counts) (int, error) {
	return lowestOver(c, sanmaReplacementNumber)
}

func SanmaRegular(c tile.Counts) (int, error) {
	return regularOver(c, sanmaReplacementNumber)
}

func sanmaReplacementNumber(counts [tile.KindCount]uint8, sets int) int {
	runlessMan := []uint8{counts[oneMan], counts[nineMan], 0, 0, 0, 0, 0}
	return replacementNumberFrom(honorNumbers(runlessMan), counts, sets)
}
