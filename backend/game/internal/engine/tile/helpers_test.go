package tile_test

import (
	"testing"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
)

func mustTile(t *testing.T, mpsz string) tile.Tile {
	t.Helper()
	parsed, err := tile.ParseTile(mpsz)
	if err != nil {
		t.Fatalf("ParseTile(%q) error = %v", mpsz, err)
	}

	return parsed
}

func mustTiles(t *testing.T, mpsz string) []tile.Tile {
	t.Helper()
	parsed, err := tile.ParseTiles(mpsz)
	if err != nil {
		t.Fatalf("ParseTiles(%q) error = %v", mpsz, err)
	}

	return parsed
}

func plainTiles(t *testing.T, kinds ...tile.Kind) []tile.Tile {
	t.Helper()
	tiles := make([]tile.Tile, 0, len(kinds))
	for _, kind := range kinds {
		plain, ok := tile.NewTile(kind)
		if !ok {
			t.Fatalf("NewTile(%d) refused", kind)
		}

		tiles = append(tiles, plain)
	}

	return tiles
}

func redFive(t *testing.T, kind tile.Kind) tile.Tile {
	t.Helper()
	red, ok := tile.RedFive(kind)
	if !ok {
		t.Fatalf("RedFive(%d) refused", kind)
	}

	return red
}

func mustID(t *testing.T, n int) tile.TileID {
	t.Helper()
	id, ok := tile.NewTileID(n)
	if !ok {
		t.Fatalf("NewTileID(%d) refused", n)
	}

	return id
}
