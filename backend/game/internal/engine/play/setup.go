package play

import (
	"strconv"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
)

// Ruleset names the rules a game plays under. Its zero value is RulesetRonin4P, the default.
type Ruleset uint8

const (
	RulesetRonin4P Ruleset = iota
	RulesetRonin3P
	RulesetTenhou4P
	RulesetTenhou3P
	RulesetRRC4P
	RulesetRRC3P
	RulesetRonin4PTonpusen
	RulesetRonin3PTonpusen
)

func (r Ruleset) Table() tile.Table {
	switch r {
	case RulesetRonin4P, RulesetTenhou4P, RulesetRRC4P, RulesetRonin4PTonpusen:
		return tile.FourPlayer
	case RulesetRonin3P, RulesetTenhou3P, RulesetRRC3P, RulesetRonin3PTonpusen:
		return tile.ThreePlayer
	default:
		panic(EngineFaultError{Err: UnknownRulesetError{Ruleset: r}})
	}
}

type Length uint8

const (
	Hanchan Length = iota
	Tonpusen
)

const (
	hanchanWinds  = 2
	tonpusenWinds = 1
)

func (l Length) Winds() int {
	if l == Tonpusen {
		return tonpusenWinds
	}

	return hanchanWinds
}

func (r Ruleset) Length() Length {
	switch r {
	case RulesetRonin4P, RulesetRonin3P, RulesetTenhou4P, RulesetTenhou3P, RulesetRRC4P, RulesetRRC3P:
		return Hanchan
	case RulesetRonin4PTonpusen, RulesetRonin3PTonpusen:
		return Tonpusen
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
