package offer

import (
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/internal/rules"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
)

func NukiOffers(
	hand []tile.TileID, drawn tile.TileID, inRiichi bool, liveTiles int, ruleset play.Ruleset,
) []play.Action {
	if liveTiles == 0 || heldCount(hand, tile.KindNorth) == 0 || !rules.Of(ruleset).Nuki {
		return nil
	}

	var offers []play.Action
	for north := range tile.HeldCopies(hand, tile.KindNorth) {
		if !inRiichi || north == drawn {
			offers = append(offers, play.NukiAction(north))
		}
	}

	return offers
}
