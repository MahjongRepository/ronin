package score

import "github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"

const (
	firstMan tile.Kind = 0
	ninthMan tile.Kind = 8
)

func sanmaIndicatorToDora(indicator tile.Kind) tile.Kind {
	if indicator == firstMan {
		return ninthMan
	}

	return indicatorToDora(indicator)
}
