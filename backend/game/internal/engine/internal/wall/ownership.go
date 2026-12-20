package wall

import (
	"iter"
	"strconv"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
)

// MissingTileError reports a tile that neither the wall nor any held tile is.
type MissingTileError struct {
	Tile tile.TileID
}

func (e MissingTileError) Error() string {
	return "tile " + strconv.Itoa(e.Tile.Index()) + " is nowhere"
}

// TileInTwoPlacesError reports a tile that is in more than one place.
type TileInTwoPlacesError struct {
	Tile tile.TileID
}

func (e TileInTwoPlacesError) Error() string {
	return "tile " + strconv.Itoa(e.Tile.Index()) + " is in more than one place"
}

type ForeignTileError struct {
	Tile tile.TileID
}

func (e ForeignTileError) Error() string {
	return "tile " + strconv.Itoa(e.Tile.Index()) + " is not in the tile set"
}

func CheckOwnership(w Wall, held iter.Seq[tile.TileID], tileSet tile.Kinds) error {
	var counts [tile.TileIDCount]int
	for _, id := range w.Tiles() {
		counts[id.Index()]++
	}

	for id := range held {
		counts[id.Index()]++
	}

	for _, id := range tile.AllTileIDs() {
		inSet := tileSet.Contains(id.Kind())
		switch count := counts[id.Index()]; {
		case count > 0 && !inSet:
			return ForeignTileError{Tile: id}
		case count == 0 && inSet:
			return MissingTileError{Tile: id}
		case count > 1:
			return TileInTwoPlacesError{Tile: id}
		}
	}

	return nil
}
