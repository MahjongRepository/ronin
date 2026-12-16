package score

import "testing"

func TestIndicatorToDora_ShouldPointToTheNextTileOfItsGroup(t *testing.T) {
	for _, tc := range []struct{ indicator, dora string }{
		{"4m", "5m"}, {"1p", "2p"}, {"1s", "2s"}, {"9m", "1m"}, {"2z", "3z"}, {"4z", "1z"}, {"5z", "6z"}, {"7z", "5z"},
	} {
		t.Run(tc.indicator, func(t *testing.T) {
			if got := indicatorToDora(kindOf(t, tc.indicator)); got != kindOf(t, tc.dora) {
				t.Errorf("indicatorToDora(%s) = %d, want %s", tc.indicator, got, tc.dora)
			}
		})
	}
}
