package score

import "github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"

const (
	windCount   = 4
	dragonCount = 3
	suitRanks   = 9
)

func indicatorToDora(indicator tile.Kind) tile.Kind {
	if !indicator.IsHonor() {
		rank := tile.Kind(indicator.Simplify())
		return indicator - rank + (rank+1)%suitRanks
	}

	if indicator <= tile.KindNorth {
		return tile.KindEast + (indicator-tile.KindEast+1)%windCount
	}

	return tile.KindHaku + (indicator-tile.KindHaku+1)%dragonCount
}

func doraKind(indicator tile.Kind, table tile.Table) tile.Kind {
	switch table {
	case tile.FourPlayer:
		return indicatorToDora(indicator)
	case tile.ThreePlayer:
		return sanmaIndicatorToDora(indicator)
	default:
		panic("score: unknown table")
	}
}

func countDoraForHand(
	counts [tile.KindCount]uint8, northsSetAside int, indicators []tile.Tile, table tile.Table,
) int {
	dora := 0
	for _, indicator := range indicators {
		kind := doraKind(indicator.Kind(), table)
		dora += int(counts[kind])
		if kind == tile.KindNorth {
			dora += northsSetAside
		}
	}

	return dora
}
