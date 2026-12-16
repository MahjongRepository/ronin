package tileimage_test

import (
	"errors"
	"strings"
	"testing"

	"github.com/google/go-cmp/cmp"

	"github.com/MahjongRepository/ronin/backend/game_v2/internal/tileimage"
)

func upright(symbol string) tileimage.Item {
	return tileimage.Item{Symbol: symbol}
}

func sideways(symbol string) tileimage.Item {
	return tileimage.Item{Symbol: symbol, Placement: tileimage.Sideways}
}

func added(symbol string) tileimage.Item {
	return tileimage.Item{Symbol: symbol, Placement: tileimage.Added}
}

var gap = tileimage.Item{Gap: true}

func TestParse_WhenTheNotationSpellsARow_ShouldReadEveryTileItsPlacementAndTheGaps(t *testing.T) {
	for _, tc := range []struct {
		name     string
		notation string
		want     []tileimage.Item
	}{
		{name: "hand with a red five", notation: "40p1z", want: []tileimage.Item{upright("4p"), upright("0p"), upright("1z")}},
		{name: "mpsz aliases", notation: "r5m1h", want: []tileimage.Item{upright("0m"), upright("5m"), upright("1z")}},
		{
			name:     "closed kan between gaps",
			notation: "1m_x55mx_",
			want:     []tileimage.Item{upright("1m"), gap, upright("back"), upright("5m"), upright("5m"), upright("back"), gap},
		},
		{name: "chi, the called tile first", notation: "4-56s", want: []tileimage.Item{sideways("4s"), upright("5s"), upright("6s")}},
		{name: "pon marked after its suit", notation: "3m3m3m-", want: []tileimage.Item{upright("3m"), upright("3m"), sideways("3m")}},
		{
			name:     "added kan within one suit",
			notation: "33-3=3m",
			want:     []tileimage.Item{upright("3m"), sideways("3m"), added("3m"), upright("3m")},
		},
		{
			name:     "added kan tile by tile",
			notation: "3m3m-3m=3m",
			want:     []tileimage.Item{upright("3m"), sideways("3m"), added("3m"), upright("3m")},
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			got, err := tileimage.Parse(tc.notation)
			if err != nil {
				t.Fatalf("Parse(%q) error = %v", tc.notation, err)
			}

			if diff := cmp.Diff(tc.want, got); diff != "" {
				t.Errorf("Parse(%q) mismatch (-want +got):\n%s", tc.notation, diff)
			}
		})
	}
}

func TestParse_WhenTheRowIsTooLong_ShouldRefuseIt(t *testing.T) {
	for _, tc := range []struct {
		name     string
		notation string
	}{
		{name: "one tile past the limit", notation: strings.Repeat("1z", tileimage.MaxTiles+1)},
		{name: "notation past its byte limit", notation: "1z" + strings.Repeat("_", tileimage.MaxNotationBytes)},
	} {
		t.Run(tc.name, func(t *testing.T) {
			_, err := tileimage.Parse(tc.notation)
			if !errors.Is(err, tileimage.ErrTooManyTiles) {
				t.Errorf("Parse error = %v, want ErrTooManyTiles", err)
			}
		})
	}

	_, err := tileimage.Parse(strings.Repeat("1z", tileimage.MaxTiles))
	if err != nil {
		t.Errorf("Parse of %d tiles error = %v, want none", tileimage.MaxTiles, err)
	}
}
