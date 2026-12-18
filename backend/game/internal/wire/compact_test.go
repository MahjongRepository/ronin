package wire

import "testing"

func TestPackDiscard_ShouldPackTheTsumogiriAndRiichiFlagsAboveTheSeatAndTile(t *testing.T) {
	tests := []struct {
		name string
		move Move
		want int
	}{
		{"no flag", Move{Seat: seatOf(t, 2), Tile: tileIDOf(t, 37)}, 309},
		{"tsumogiri", Move{Seat: seatOf(t, 2), Tile: tileIDOf(t, 37), Tsumogiri: true}, 853},
		{"riichi", Move{Seat: seatOf(t, 2), Tile: tileIDOf(t, 37), Riichi: true}, 1397},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			packed := PackDiscard(tc.move)
			unpacked, err := UnpackDiscard(packed)
			if packed != tc.want || err != nil || unpacked != tc.move {
				t.Errorf("PackDiscard(%v) = %d, unpacked to %v %v; want %d back", tc.move, packed, unpacked, err, tc.want)
			}
		})
	}
}
