package play

import (
	"strconv"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
)

// Ruleset names the rules a game plays under: a base ruleset, one of the constants below, with the
// Variations on top. Its zero value is RulesetRonin4P, the default.
type Ruleset uint32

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

// Variations is a set of single rules a table plays differently from its base ruleset: the flags below
// and, above them, the starting score in hundreds.
type Variations uint32

const (
	VariationWideUma Variations = 1 << iota
	VariationNoTobi
	VariationNoAgariyame
	VariationNoExtension
	VariationSplitTies
	VariationSingleYakuman
	VariationTripleRonAborts
	VariationNoOka
)

const (
	variationsShift    = 8
	startingScoreShift = 8

	minStartingScore  = 10000
	maxStartingScore  = 100000
	startingScoreUnit = 100
)

// VaryStartingScore returns the variation that deals every player score points; false for a score no
// table plays from.
func VaryStartingScore(score int) (Variations, bool) {
	if score < minStartingScore || score > maxStartingScore || score%startingScoreUnit != 0 {
		return 0, false
	}

	return Variations(score/startingScoreUnit) << startingScoreShift, true
}

func (v Variations) StartingScore() (int, bool) {
	hundreds := int(v >> startingScoreShift)
	return hundreds * startingScoreUnit, hundreds != 0
}

// With returns r's base ruleset with exactly variations on top.
func (r Ruleset) With(variations Variations) Ruleset {
	return r.Base() | Ruleset(variations)<<variationsShift
}

func (r Ruleset) Base() Ruleset {
	return r & (1<<variationsShift - 1)
}

func (r Ruleset) Variations() Variations {
	return Variations(r >> variationsShift)
}

// TakesVariations reports whether single rules of r's base ruleset can be varied.
func (r Ruleset) TakesVariations() bool {
	switch r.Base() {
	case RulesetRonin4P, RulesetRonin4PTonpusen:
		return true
	case RulesetRonin3P, RulesetRonin3PTonpusen, RulesetTenhou4P, RulesetTenhou3P, RulesetRRC4P, RulesetRRC3P:
	}

	return false
}

func (v Variations) Has(variation Variations) bool {
	return v&variation != 0
}

func (r Ruleset) Table() tile.Table {
	switch r.Base() {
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
	switch r.Base() {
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
