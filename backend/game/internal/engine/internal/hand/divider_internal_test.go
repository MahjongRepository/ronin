package hand

import "testing"

func TestSuitReadingsOf_WhenSuitIsTheWidest_ShouldFillEveryReadingSlot(t *testing.T) {
	widestSuit := suitCounts{3, 4, 4, 3, 0, 0, 0, 0, 0}

	readings := suitReadingsOf(widestSuit, 0, 2)
	if readings.len != maxSuitReadings {
		t.Errorf("suitReadingsOf gave %d readings, want %d", readings.len, maxSuitReadings)
	}
}
