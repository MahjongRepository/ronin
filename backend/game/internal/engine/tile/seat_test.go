package tile_test

import (
	"strconv"
	"testing"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
)

func TestSeatWind_ShouldStartEastAtTheDealerAndFollowTurnOrder(t *testing.T) {
	seats := tile.Seats()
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
				got[i] = seat.Wind(c.dealer)
			}
			if got != c.want {
				t.Errorf("winds with dealer %d = %v, want %v", c.dealer.Index(), got, c.want)
			}
		})
	}
}
