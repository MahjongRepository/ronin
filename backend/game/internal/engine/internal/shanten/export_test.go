package shanten

import "github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"

func Chiitoitsu(c tile.Counts) int {
	return chiitoitsu(c.AtLeast(1), c.AtLeast(2))
}

func Kokushi(c tile.Counts) int {
	return kokushi(c.AtLeast(1), c.AtLeast(2))
}
