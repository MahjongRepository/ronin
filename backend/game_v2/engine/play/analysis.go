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
	Improving  tile.Kinds
	Irregular  tile.Kinds
	Tiles      int
	SecondStep SecondStep
}

// SecondStep is the two-step acceptance of a hand that keeps the lowest shanten, one shanten or
// more: for each improving kind, its tiles left times the acceptance of the best discard after
// drawing it that lowers the shanten again. Counted is false where the hand has none.
type SecondStep struct {
	Tiles   int
	Counted bool
}
