package wall

import (
	"slices"
	"strconv"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine/internal/rng"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
)

const (
	deadWallStacks  = 7
	indicatorStacks = 5
	rinshanStacks   = deadWallStacks - indicatorStacks
	rinshanTiles    = 2 * rinshanStacks
	dealtTiles      = tile.MaxSeats * StartingHandSize
)

const LiveWallSize = tile.TileIDCount - 2*deadWallStacks

const StartingHandSize = 13

const LiveTilesAtDeal = LiveWallSize - dealtTiles

// Stack is one stack of the dead wall: Top lies over Bottom. Top is a rinshan tile drawn first or a
// dora indicator, Bottom a rinshan tile drawn second or an ura dora indicator.
type Stack struct {
	Top, Bottom tile.TileID
}

type Wall struct {
	live             [LiveWallSize]tile.TileID
	liveSize         uint8
	replacementDraws uint8
	drawn            int
	reserved         int
	rinshan          [rinshanTiles]tile.TileID
	indicators       [indicatorStacks]Stack
	revealed         int
	pending          int
	dice             tile.Dice
}

type shape struct {
	stacksPerSeat    int
	replacementDraws int
}

func fourPlayerShape() shape {
	return shape{stacksPerSeat: 17, replacementDraws: rinshanTiles}
}

func shapeOf(table tile.Table) shape {
	switch table {
	case tile.FourPlayer:
		return fourPlayerShape()
	case tile.ThreePlayer:
		return sanmaShape()
	default:
		panic("wall: unknown table")
	}
}

func stackCount(table tile.Table) int {
	return shapeOf(table).stacksPerSeat * table.SeatCount()
}

func liveWallSize(table tile.Table) int {
	return 2 * (stackCount(table) - deadWallStacks)
}

// DuplicateTileError reports an explicit wall that lists Tile more than once.
type DuplicateTileError struct {
	Tile tile.TileID
}

func (e DuplicateTileError) Error() string {
	return "the wall lists tile " + strconv.Itoa(e.Tile.Index()) + " twice"
}

type RinshanExhaustedError struct{}

func (RinshanExhaustedError) Error() string {
	return "no rinshan tile is left"
}

// LiveWallEmptyError reports a rinshan draw with no live tile left to move into the reserve.
type LiveWallEmptyError struct{}

func (LiveWallEmptyError) Error() string {
	return "the live wall is empty"
}

// IndicatorsExhaustedError reports a dora reveal or deferral when every indicator is revealed or
// pending.
type IndicatorsExhaustedError struct{}

func (IndicatorsExhaustedError) Error() string {
	return "every dora indicator is revealed or pending"
}

func BreakStack(dice tile.Dice, dealer tile.Seat, table tile.Table) int {
	diceSum := dice.Sum()
	target := (dealer.Index() + diceSum - 1) % table.SeatCount()
	return ((target+1)*shapeOf(table).stacksPerSeat - diceSum) % stackCount(table)
}

// FromSeed returns the wall of round roundNumber of the game with seed, broken for dealer.
func FromSeed(seed rng.Seed, roundNumber uint32, dealer tile.Seat, table tile.Table) Wall {
	switch table {
	case tile.FourPlayer:
		shuffled, dice := rng.RoundWall(seed, roundNumber)
		return FromShuffle(shuffled[:], dice, dealer, table)
	case tile.ThreePlayer:
		shuffled, dice := rng.SanmaRoundWall(seed, roundNumber)
		return FromShuffle(shuffled[:], dice, dealer, table)
	default:
		panic("wall: unknown table")
	}
}

// FromShuffle breaks a shuffled ring at the stack dice and dealer pick. Stack k of the ring holds
// shuffled[2k] on top of shuffled[2k+1].
func FromShuffle(shuffled []tile.TileID, dice tile.Dice, dealer tile.Seat, table tile.Table) Wall {
	start, totalStacks := BreakStack(dice, dealer, table), stackCount(table)
	stack := func(k int) Stack {
		return Stack{Top: shuffled[2*k], Bottom: shuffled[2*k+1]}
	}

	var dead [deadWallStacks]Stack
	for i := range dead {
		dead[i] = stack((start + i) % totalStacks)
	}

	var live [LiveWallSize]tile.TileID
	for i := range totalStacks - deadWallStacks {
		s := stack((start + totalStacks - 1 - i) % totalStacks)
		live[2*i], live[2*i+1] = s.Top, s.Bottom
	}

	return fromParts(live, dead, dice, table)
}

func FromTiles(tiles [tile.TileIDCount]tile.TileID) (Wall, error) {
	return fromTiles(tiles[:], tile.FourPlayer)
}

func fromTiles(tiles []tile.TileID, table tile.Table) (Wall, error) {
	tileSet := table.Kinds()
	var seen [tile.TileIDCount]bool
	for _, id := range tiles {
		if !tileSet.Contains(id.Kind()) {
			return Wall{}, ForeignTileError{Tile: id}
		}

		if seen[id.Index()] {
			return Wall{}, DuplicateTileError{Tile: id}
		}

		seen[id.Index()] = true
	}

	liveSize := liveWallSize(table)
	var dead [deadWallStacks]Stack
	for i := range dead {
		dead[i] = Stack{Top: tiles[liveSize+i], Bottom: tiles[liveSize+deadWallStacks+i]}
	}

	var live [LiveWallSize]tile.TileID
	copy(live[:], tiles[:liveSize])
	return fromParts(live, dead, tile.Dice{First: 1, Second: 1}, table), nil
}

func fromParts(live [LiveWallSize]tile.TileID, dead [deadWallStacks]Stack, dice tile.Dice, table tile.Table) Wall {
	return Wall{
		live:             live,
		liveSize:         uint8(liveWallSize(table)),
		replacementDraws: uint8(shapeOf(table).replacementDraws),
		rinshan:          [rinshanTiles]tile.TileID{dead[0].Top, dead[0].Bottom, dead[1].Top, dead[1].Bottom},
		indicators:       [indicatorStacks]Stack(dead[2:]),
		revealed:         1,
		dice:             dice,
	}
}

func (w *Wall) Deal(dealer tile.Seat, table tile.Table) [tile.MaxSeats][StartingHandSize]tile.TileID {
	var hands [tile.MaxSeats][StartingHandSize]tile.TileID
	var held [tile.MaxSeats]int
	next := 0
	for _, size := range [...]int{4, 4, 4, 1} {
		seat := dealer
		for range table.SeatCount() {
			i := seat.Index()
			copy(hands[i][held[i]:], w.live[next:next+size])
			held[i] += size
			next += size
			seat = table.Next(seat)
		}
	}

	for i := range hands {
		slices.SortFunc(hands[i][:], tile.TileID.Compare)
	}

	w.drawn = next
	return hands
}

// Draw draws the next live tile; false once the live wall is empty.
func (w *Wall) Draw() (tile.TileID, bool) {
	if w.LiveCount() == 0 {
		return tile.TileID{}, false
	}

	w.drawn++
	return w.live[w.drawn-1], true
}

func (w *Wall) DrawRinshan() (tile.TileID, error) {
	if w.reserved == int(w.replacementDraws) {
		return tile.TileID{}, RinshanExhaustedError{}
	}

	if w.LiveCount() == 0 {
		return tile.TileID{}, LiveWallEmptyError{}
	}

	drawn := w.nextReplacement()
	w.reserved++
	return drawn, nil
}

// Live returns a copy of the live tiles in draw order.
func (w Wall) Live() []tile.TileID {
	return slices.Clone(w.live[w.drawn : int(w.liveSize)-w.reserved])
}

// LiveCount returns how many live tiles are left.
func (w Wall) LiveCount() int {
	return int(w.liveSize) - w.reserved - w.drawn
}

// Rinshan returns a copy of the rinshan tiles left, in draw order.
func (w Wall) Rinshan() []tile.TileID {
	return slices.Clone(w.rinshan[min(w.reserved, rinshanTiles):])
}

// Indicators returns the five indicator stacks, in reveal order.
func (w Wall) Indicators() [indicatorStacks]Stack {
	return w.indicators
}

func (w Wall) Reserve() []tile.TileID {
	reserve := make([]tile.TileID, 0, w.reserved)
	for i := w.retiredThenDrawn(); i < w.reserved; i++ {
		reserve = append(reserve, w.retired(i))
	}

	return reserve
}

// RevealedCount returns how many dora indicators are revealed, 1 to 5.
func (w Wall) RevealedCount() int {
	return w.revealed
}

// PendingDoraCount returns how many kan dora reveals are deferred.
func (w Wall) PendingDoraCount() int {
	return w.pending
}

// Dice returns the dice of the wall break.
func (w Wall) Dice() tile.Dice {
	return w.dice
}

// Tiles returns every tile the wall owns: live, rinshan, the indicator stacks top then bottom,
// and the reserve.
func (w Wall) Tiles() []tile.TileID {
	owned := w.Live()
	owned = append(owned, w.Rinshan()...)
	for _, s := range w.indicators {
		owned = append(owned, s.Top, s.Bottom)
	}

	return append(owned, w.Reserve()...)
}
