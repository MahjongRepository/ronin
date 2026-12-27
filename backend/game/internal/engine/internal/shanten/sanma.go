package shanten

import "github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"

const (
	oneMan  = 0
	nineMan = 8
)

func SanmaLowest(c tile.Counts) (int, error) {
	return lowestOver(c, terminalManOnly)
}

func SanmaRegular(c tile.Counts) (int, error) {
	return regularOver(c, terminalManOnly)
}

func terminalManNumbers(man []uint8) groupNumbers {
	return honorNumbers([]uint8{man[oneMan], man[nineMan], 0, 0, 0, 0, 0})
}
