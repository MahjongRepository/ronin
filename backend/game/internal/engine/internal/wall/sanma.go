package wall

import "github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"

func sanmaShape() shape {
	return shape{stacksPerSeat: 18, replacementDraws: 8}
}

func SanmaFromTiles(tiles [tile.SanmaTileIDCount]tile.TileID) (Wall, error) {
	return fromTiles(tiles[:], tile.ThreePlayer)
}

func (w *Wall) nextReplacement() tile.TileID {
	if w.reserved < rinshanTiles {
		return w.rinshan[w.reserved]
	}

	return w.retired(w.retiredThenDrawn())
}

func (w *Wall) retired(nth int) tile.TileID {
	return w.live[int(w.liveSize)-1-nth]
}

func (w *Wall) retiredThenDrawn() int {
	return max(0, w.reserved-rinshanTiles)
}
