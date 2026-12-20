package play

import (
	"strconv"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
)

// Ruleset names the rules a game plays under. Its zero value is RulesetTenhou, the default.
type Ruleset uint8

const (
	RulesetTenhou Ruleset = iota
	RulesetRRC
)

func (r Ruleset) Table() tile.Table {
	switch r {
	case RulesetTenhou, RulesetRRC:
		return tile.FourPlayer
	default:
		panic(EngineFaultError{Err: UnknownRulesetError{Ruleset: r}})
	}
}

type UnknownRulesetError struct {
	Ruleset Ruleset
}

func (e UnknownRulesetError) Error() string {
	return "unknown ruleset " + strconv.Itoa(int(e.Ruleset))
}

//sumtype:decl
type WallSource interface {
	isWallSource()
}

// Seeded takes every round's wall, the first dealer and the dice from Seed, a shake256-v1 seed of
// 96 bytes.
type Seeded struct {
	Seed [96]byte
}

// Fixed takes one explicit wall per round in turn: 122 live tiles in draw order, then the 7 dead
// wall tops, then the 7 bottoms. Seat 0 deals first and every throw is (1, 1).
type Fixed struct {
	Walls [][tile.TileIDCount]tile.TileID
}

type SanmaFixed struct {
	Walls [][tile.SanmaTileIDCount]tile.TileID
}

func (Seeded) isWallSource()     {}
func (Fixed) isWallSource()      {}
func (SanmaFixed) isWallSource() {}

// StartPosition is a game state to start from instead of East 1 with the starting scores. Scores
// are by seat; Honba and RiichiSticks count 0 or more; RoundNumber counts every hand played
// before this one, which also picks a seeded wall. A game accepts only a position it can reach:
// every score a whole number of hundreds and, where the ruleset busts players, at or above the
// tobi threshold, the scores and the riichi sticks adding up to four starting scores, and the wind
// East, South or, where the ruleset plays it, West.
type StartPosition struct {
	Scores       [tile.MaxSeats]int
	Honba        int
	RiichiSticks int
	Dealer       tile.Seat
	Wind         tile.Wind
	RoundNumber  uint32
}

// RoundDeal is one round as its seed breaks and deals it, for the tools that sample the seed: the
// live wall before the deal in draw order; the dead wall's 14 tiles, the 4 rinshan tiles in draw
// order and then each of the 5 indicator stacks top then bottom (not the 7 tops then 7 bottoms of a
// fixed wall); the first dora indicator; each seat's starting hand sorted by id; and the dealer's
// first draw.
type RoundDeal struct {
	Live          []tile.TileID
	DeadWall      []tile.TileID
	DoraIndicator tile.TileID
	Hands         [tile.MaxSeats][]tile.TileID
	DealerDraw    tile.TileID
}
