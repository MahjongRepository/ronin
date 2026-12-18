package tile_test

import (
	"testing"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
)

func TestTileIDTile_WhenAkaDoraIsEnabled_ShouldReadIDs16And52And88AsTheRedFives(t *testing.T) {
	for _, id := range tile.AllTileIDs() {
		got := id.Tile(tile.AkaDoraEnabled)
		wantRed := id.Index() == 16 || id.Index() == 52 || id.Index() == 88
		if got.Kind() != tile.Kind(id.Index()/4) || got.IsRed() != wantRed {
			t.Errorf("TileID %d Tile = %v, want kind %d red %v", id.Index(), got, id.Index()/4, wantRed)
		}
	}

	if got := mustID(t, 52).Tile(tile.AkaDoraEnabled); got != redFive(t, 13) {
		t.Errorf("TileID 52 Tile = %v, want 0p", got)
	}
}

func TestTileIDTile_WhenAkaDoraIsDisabled_ShouldReadEveryFiveAsPlain(t *testing.T) {
	for _, id := range tile.AllTileIDs() {
		want, _ := tile.NewTile(id.Kind())
		if got := id.Tile(tile.AkaDoraDisabled); got != want {
			t.Errorf("TileID %d Tile = %v, want %v", id.Index(), got, want)
		}
	}
}
