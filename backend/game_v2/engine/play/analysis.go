package play

import "github.com/MahjongRepository/ronin/backend/game_v2/engine/tile"

type HandAnalysis struct {
	Left    [tile.KindCount]uint8
	All     HandEfficiency
	Regular HandEfficiency
}

type HandEfficiency struct {
	Shanten  int
	Discards []DiscardEfficiency
	Draws    Acceptance
}

type DiscardEfficiency struct {
	Discard tile.Tile
	Shanten int
	Acceptance
}

type Acceptance struct {
	Improving tile.Kinds
	Irregular tile.Kinds
	Tiles     int
}
