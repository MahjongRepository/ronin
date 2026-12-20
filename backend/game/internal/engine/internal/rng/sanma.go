package rng

import "github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"

const (
	sanmaWallDomain   = "ronin-sanma-wall-shake256-v1:"
	sanmaDealerDomain = "ronin-sanma-dealer-shake256-v1:"
	sanmaSeatDomain   = "ronin-sanma-seat-shake256-v1:"
)

func SanmaRoundWall(seed Seed, roundNumber uint32) ([tile.SanmaTileIDCount]tile.TileID, tile.Dice) {
	words := newRoundStream(sanmaWallDomain, seed, roundNumber)

	tiles := tile.SanmaTileIDs()
	shuffle(tiles[:], words.next)

	return tiles, rollDice(words.next)
}
