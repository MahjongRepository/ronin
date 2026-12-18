package shanten_test

import (
	"errors"
	"testing"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine/internal/shanten"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
)

func TestLowest_WhenNoHandHasTheTileCount_ShouldRefuseIt(t *testing.T) {
	tests := []struct {
		hand string
		want error
	}{
		{"", tile.InvalidTileCountError{Count: 0}},
		{"123456789m", tile.InvalidTileCountError{Count: 9}},
		{"111222333444555m", tile.TooManyTilesError{Count: 15}},
	}
	for _, tc := range tests {
		t.Run(tc.hand, func(t *testing.T) {
			_, err := shanten.Lowest(mustCounts(t, tc.hand))
			if !errors.Is(err, tc.want) {
				t.Errorf("Lowest(%q) error = %v, want %v", tc.hand, err, tc.want)
			}
		})
	}
}
