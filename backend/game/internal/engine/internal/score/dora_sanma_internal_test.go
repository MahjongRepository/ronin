package score

import (
	"testing"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
)

func TestDoraKind_WhenTheTableIsSanma_ShouldSkipTheMissingManTiles(t *testing.T) {
	for _, tc := range []struct{ indicator, dora string }{{"1m", "9m"}, {"9m", "1m"}, {"1p", "2p"}, {"3z", "4z"}} {
		t.Run(tc.indicator, func(t *testing.T) {
			if got := doraKind(kindOf(t, tc.indicator), tile.ThreePlayer); got != kindOf(t, tc.dora) {
				t.Errorf("doraKind(%s) = %d, want %s", tc.indicator, got, tc.dora)
			}
		})
	}
}
