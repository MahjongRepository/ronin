package tile_test

import (
	"slices"
	"strconv"
	"testing"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
)

func TestSeatWind_ShouldStartEastAtTheDealerAndFollowTurnOrder(t *testing.T) {
	seats := slices.Collect(tile.FourPlayer.Seats())
	for _, c := range []struct {
		dealer tile.Seat
		want   [4]tile.Wind
	}{
		{seats[2], [4]tile.Wind{tile.West, tile.North, tile.East, tile.South}},
		{seats[0], [4]tile.Wind{tile.East, tile.South, tile.West, tile.North}},
	} {
		t.Run("dealer "+strconv.Itoa(c.dealer.Index()), func(t *testing.T) {
			var got [4]tile.Wind
			for i, seat := range seats {
				got[i] = tile.FourPlayer.Wind(seat, c.dealer)
			}
			if got != c.want {
				t.Errorf("winds with dealer %d = %v, want %v", c.dealer.Index(), got, c.want)
			}
		})
	}
}

func TestThreePlayerTable_ShouldWrapTurnOrderAndWindsAtThreeSeats(t *testing.T) {
	seats := slices.Collect(tile.ThreePlayer.Seats())
	if len(seats) != 3 {
		t.Fatalf("seats = %v, want three", seats)
	}

	first, second, last := seats[0], seats[1], seats[2]
	if got := tile.ThreePlayer.Next(last); got != first {
		t.Errorf("next after the last seat = %d, want %d", got.Index(), first.Index())
	}

	if got := tile.ThreePlayer.Kamicha(first); got != last {
		t.Errorf("kamicha of the first seat = %d, want %d", got.Index(), last.Index())
	}

	if got := tile.ThreePlayer.Distance(first, second); got != 2 {
		t.Errorf("distance of the first seat from the second = %d, want 2", got)
	}

	var winds []tile.Wind
	for _, seat := range seats {
		winds = append(winds, tile.ThreePlayer.Wind(seat, second))
	}
	if want := []tile.Wind{tile.West, tile.East, tile.South}; !slices.Equal(winds, want) {
		t.Errorf("winds with the second seat dealing = %v, want %v", winds, want)
	}
}
