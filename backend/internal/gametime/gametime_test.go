package gametime

import (
	"testing"
	"time"
)

func TestColumn_ShouldKeepTheTextStoredRowsAreComparedBy(t *testing.T) {
	moscow := time.FixedZone("UTC+3", 3*60*60)
	for at, want := range map[time.Time]string{
		time.Date(2026, 11, 19, 13, 42, 7, 0, moscow):     "2026-11-19T10:42:07+00:00",
		time.Date(2026, 11, 19, 13, 42, 7, 5000, moscow):  "2026-11-19T10:42:07.000005+00:00",
		time.Date(2026, 11, 19, 13, 42, 7, 999, time.UTC): "2026-11-19T13:42:07+00:00",
		time.Date(2026, 11, 19, 13, 42, 7, 5e8, time.UTC): "2026-11-19T13:42:07.500000+00:00",
	} {
		if got := Column(at); got != want {
			t.Errorf("Column(%v) = %q, want %q", at, got, want)
		}
	}
}

func TestParseOffsetFreeAsUTC_ShouldReadEveryStoredSpelling(t *testing.T) {
	want := time.Date(2026, 11, 19, 10, 42, 7, 5000, time.UTC)
	for _, stored := range []string{
		"2026-11-19T10:42:07.000005+00:00",
		"2026-11-19T10:42:07.000005Z",
		"2026-11-19T13:42:07.000005+03:00",
		"2026-11-19T10:42:07.000005",
	} {
		got, err := ParseOffsetFreeAsUTC(stored)
		if err != nil || !got.Equal(want) {
			t.Errorf("ParseOffsetFreeAsUTC(%q) = %v, %v, want %v", stored, got, err, want)
		}
	}
}
