package shanten

import (
	"testing"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
)

func groupCountsUpTo14Tiles(kinds int, yield func([]uint8)) {
	counts := make([]uint8, kinds)
	var fill func(kind, tiles int)
	fill = func(kind, tiles int) {
		if kind == kinds {
			yield(counts)
			return
		}

		for count := 0; count <= tile.CopiesPerKind && tiles+count <= tile.MaxConcealedTiles; count++ {
			counts[kind] = uint8(count)
			fill(kind+1, tiles+count)
		}

		counts[kind] = 0
	}

	fill(0, 0)
}

func TestHash_WhenEveryGroupOfUpTo14TilesIsHashed_ShouldGiveEachItsOwnMapEntry(t *testing.T) {
	tests := []struct {
		name    string
		kinds   int
		indexOf func([]uint8) int
		blob    string
	}{
		{name: "shupai", kinds: 9, indexOf: suitIndex, blob: shupaiReplacementNumbers},
		{name: "zipai", kinds: 7, indexOf: honorIndex, blob: zipaiReplacementNumbers},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			if len(tc.blob)%entryBytes != 0 {
				t.Fatalf("map holds %d bytes, not whole entries", len(tc.blob))
			}
			hits := make([]int, len(tc.blob)/entryBytes)
			groupCountsUpTo14Tiles(tc.kinds, func(counts []uint8) {
				h := tc.indexOf(counts)
				if h >= len(hits) {
					t.Fatalf("index of %v = %d, past the map's %d entries", counts, h, len(hits))
				}
				hits[h]++
			})
			for h, count := range hits {
				if count != 1 {
					t.Fatalf("map entry %d is hashed to by %d groups, want 1", h, count)
				}
			}
		})
	}
}
