package wall_test

import (
	"errors"
	"slices"
	"testing"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine/internal/wall"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
)

func physicalLayout(dealer int, dice tile.Dice, seats, stacksPerSeat int) (live, dead []int) {
	diceSum := dice.Sum()
	var walk []int
	wallSeat, position := (dealer+diceSum-1)%seats, diceSum+1
	for len(walk) < seats*stacksPerSeat {
		if position > stacksPerSeat {
			wallSeat, position = (wallSeat+seats-1)%seats, 1
		}

		walk = append(walk, wallSeat*stacksPerSeat+stacksPerSeat-position)
		position++
	}

	live, dead = walk[:len(walk)-7], slices.Clone(walk[len(walk)-7:])
	slices.Reverse(dead)
	return live, dead
}

func TestFromShuffle_WhenAnyDealerThrowsAnyDice_ShouldMatchThePhysicalCount(t *testing.T) {
	four, three := tile.AllTileIDs(), tile.SanmaTileIDs()
	for _, c := range []struct {
		table                tile.Table
		ring                 []tile.TileID
		seats, stacksPerSeat int
	}{
		{tile.FourPlayer, four[:], 4, 17},
		{tile.ThreePlayer, three[:], 3, 18},
	} {
		for dealer := range c.table.Seats() {
			for first := 1; first <= 6; first++ {
				for second := 1; second <= 6; second++ {
					dice := tile.Dice{First: first, Second: second}
					w := wall.FromShuffle(c.ring, dice, dealer, c.table)
					live, dead := physicalLayout(dealer.Index(), dice, c.seats, c.stacksPerSeat)
					stackAt := func(index int) wall.Stack {
						return wall.Stack{Top: c.ring[2*index], Bottom: c.ring[2*index+1]}
					}

					var wantLive []tile.TileID
					for _, index := range live {
						wantLive = append(wantLive, stackAt(index).Top, stackAt(index).Bottom)
					}
					if got := w.Live(); !slices.Equal(got, wantLive) {
						t.Errorf("%d seats, dealer %d, dice %v: live = %v, want %v",
							c.seats, dealer.Index(), dice, numbers(got), numbers(wantLive))
					}

					wantRinshan := []tile.TileID{
						stackAt(dead[0]).Top, stackAt(dead[0]).Bottom, stackAt(dead[1]).Top, stackAt(dead[1]).Bottom,
					}
					if got := w.Rinshan(); !slices.Equal(got, wantRinshan) {
						t.Errorf("%d seats, dealer %d, dice %v: rinshan = %v, want %v",
							c.seats, dealer.Index(), dice, numbers(got), numbers(wantRinshan))
					}

					var wantIndicators [5]wall.Stack
					for i := range wantIndicators {
						wantIndicators[i] = stackAt(dead[2+i])
					}
					if got := w.Indicators(); got != wantIndicators {
						t.Errorf("%d seats, dealer %d, dice %v: indicators = %v, want %v",
							c.seats, dealer.Index(), dice, got, wantIndicators)
					}
				}
			}
		}
	}
}

func TestFromSeed_WhenSeedIsTheFixedSeed_ShouldMatchThePinnedLayout(t *testing.T) {
	w := wall.FromSeed(fixedSeed(t), 0, seat(t, 0), tile.FourPlayer)

	if got := wall.BreakStack(w.Dice(), seat(t, 0), tile.FourPlayer); got != 24 {
		t.Errorf("break stack = %d, want 24", got)
	}
	if got := numbers(w.Live()[:8]); !slices.Equal(got, []int{0, 73, 43, 55, 19, 51, 95, 112}) {
		t.Errorf("first live = %v", got)
	}
	if got := numbers(w.Rinshan()); !slices.Equal(got, []int{30, 41, 45, 131}) {
		t.Errorf("rinshan = %v", got)
	}

	wantIndicators := [5]wall.Stack{
		stack(t, 52, 99), stack(t, 97, 127), stack(t, 18, 53), stack(t, 120, 135), stack(t, 82, 91),
	}
	if got := w.Indicators(); got != wantIndicators {
		t.Errorf("indicators = %v, want %v", got, wantIndicators)
	}

	hands := w.Deal(seat(t, 0), tile.FourPlayer)
	wantHands := [4][]int{
		{0, 6, 26, 35, 43, 54, 55, 62, 67, 73, 79, 88, 100},
		{4, 19, 23, 49, 51, 95, 101, 106, 112, 122, 124, 130, 134},
		{20, 21, 39, 40, 58, 60, 63, 69, 98, 115, 121, 132, 133},
		{5, 9, 13, 29, 33, 56, 61, 90, 92, 93, 111, 113, 116},
	}
	for i, hand := range hands {
		if got := numbers(hand[:]); !slices.Equal(got, wantHands[i]) {
			t.Errorf("hand %d = %v, want %v", i, got, wantHands[i])
		}
	}
	if drawn, ok := w.Draw(); !ok || drawn.Index() != 72 {
		t.Errorf("first draw = %d, %v; want 72", drawn.Index(), ok)
	}
}

func TestFromTiles_WhenATileIsListedTwice_ShouldRefuseNamingIt(t *testing.T) {
	tiles := tile.AllTileIDs()
	tiles[5] = id(t, 3)
	if _, err := wall.FromTiles(tiles); !errors.Is(err, wall.DuplicateTileError{Tile: id(t, 3)}) {
		t.Errorf("FromTiles error = %v, want tile 3 listed twice", err)
	}
}

func TestDeal_ShouldGiveTheDealerTheFirstBlock(t *testing.T) {
	for _, dealer := range []tile.Seat{seat(t, 0), seat(t, 2)} {
		w := orderedWall(t)
		hands := w.Deal(dealer, tile.FourPlayer)
		if got := numbers(hands[dealer.Index()][:4]); !slices.Equal(got, []int{0, 1, 2, 3}) {
			t.Errorf("dealer %d first block = %v, want 0..3", dealer.Index(), got)
		}
		if got := numbers(hands[tile.FourPlayer.Next(dealer).Index()][:4]); !slices.Equal(got, []int{4, 5, 6, 7}) {
			t.Errorf("dealer %d shimocha first block = %v, want 4..7", dealer.Index(), got)
		}
	}
}

func TestDraw_ShouldTakeTheFrontOfTheLiveWallUntilItIsEmpty(t *testing.T) {
	w := orderedWall(t)
	for want := range 122 {
		if drawn, ok := w.Draw(); !ok || drawn.Index() != want {
			t.Fatalf("draw %d = %d, %v", want, drawn.Index(), ok)
		}
	}

	if drawn, ok := w.Draw(); ok {
		t.Errorf("draw from an empty wall = %d", drawn.Index())
	}
	if w.LiveCount() != 0 || len(w.Live()) != 0 {
		t.Errorf("live = %d, want 0", w.LiveCount())
	}
}

func TestDrawRinshan_ShouldTakeTheTwoBreakSideStacksTopFirst(t *testing.T) {
	w := orderedWall(t)
	var drawn []tile.TileID
	for range 4 {
		drawn = append(drawn, mustDrawRinshan(t, &w))
	}
	if got := numbers(drawn); !slices.Equal(got, []int{122, 129, 123, 130}) {
		t.Errorf("rinshan draws = %v", got)
	}
	if len(w.Rinshan()) != 0 {
		t.Errorf("rinshan left = %v, want none", numbers(w.Rinshan()))
	}
}

func TestDrawRinshan_ShouldMoveTheLastLiveTileIntoTheReserve(t *testing.T) {
	w := orderedWall(t)
	mustDrawRinshan(t, &w)

	if got := numbers(w.Reserve()); !slices.Equal(got, []int{121}) {
		t.Errorf("reserve = %v, want [121]", got)
	}
	if got := numbers(w.Live()); !slices.Equal(got, numberRange(0, 121)) {
		t.Errorf("live = %v, want 0..120", got)
	}
	if got := len(w.Tiles()) - w.LiveCount(); got != 14 {
		t.Errorf("dead wall holds %d tiles, want 14", got)
	}
}

func TestDrawRinshan_WhenTheLiveWallIsEmpty_ShouldRefuse(t *testing.T) {
	w := orderedWall(t)
	for {
		if _, ok := w.Draw(); !ok {
			break
		}
	}

	if _, err := w.DrawRinshan(); !errors.Is(err, wall.LiveWallEmptyError{}) {
		t.Errorf("DrawRinshan error = %v, want the live wall empty", err)
	}
}

func TestDrawRinshan_WhenFourAreDrawn_ShouldRefuse(t *testing.T) {
	w := orderedWall(t)
	for range 4 {
		mustDrawRinshan(t, &w)
	}

	if _, err := w.DrawRinshan(); !errors.Is(err, wall.RinshanExhaustedError{}) {
		t.Errorf("DrawRinshan error = %v, want rinshan exhausted", err)
	}
}
