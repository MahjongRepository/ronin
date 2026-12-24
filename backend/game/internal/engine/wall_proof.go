package engine

import (
	"crypto/sha256"
	"fmt"
	"strings"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine/internal/rng"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
)

func WallSalt(seed Seed, roundNumber uint32) string {
	return rng.WallSalt(seed, roundNumber)
}

func WallCode(wall []tile.TileID, aka tile.AkaDora) string {
	var code strings.Builder
	for _, id := range wall {
		code.WriteString(id.Tile(aka).String())
	}

	return code.String()
}

func WallHash(wall []tile.TileID, aka tile.AkaDora, salt string) string {
	return fmt.Sprintf("%x", sha256.Sum256([]byte(WallCode(wall, aka)+salt)))
}
