package rng

import (
	"slices"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
)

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

func SanmaFirstDealer(seed Seed) (dealer tile.Seat, first, second tile.Dice) {
	return throwForDealer(newWordStream(sanmaDealerDomain, seed[:]), tile.ThreePlayer)
}

func SanmaSeatPermutation(seed Seed) []tile.Seat {
	seats := slices.Collect(tile.ThreePlayer.Seats())
	shuffle(seats, newWordStream(sanmaSeatDomain, seed[:]).next)
	return seats
}
