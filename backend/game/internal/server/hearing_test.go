package server

import (
	"testing"
	"time"
)

func TestHearing_WhenALinkComesBackWithItsBacklog_ShouldCountTheSilenceUntilThePeerWasHeardForAWhile(t *testing.T) {
	start := time.Date(2026, 12, 25, 0, 0, 0, 0, time.UTC)
	at := func(seconds int) time.Time { return start.Add(time.Duration(seconds) * time.Second) }
	for _, c := range []struct {
		name  string
		heard []int
		now   int
		want  int
	}{
		{"steady", []int{0, 2, 4}, 5, 1},
		{"silent", []int{0, 2}, 34, 32},
		{"an older time told late", []int{0, 4, 2}, 5, 1},
		{"backlog just in", []int{0, 2, 34, 34}, 34, 32},
		{"heard since the backlog", []int{0, 2, 34, 36, 38, 40}, 41, 1},
	} {
		t.Run(c.name, func(t *testing.T) {
			var h hearing
			for _, second := range c.heard {
				h.hear(at(second))
			}

			if got := at(c.now).Sub(h.silentSince(at(c.now))); got != time.Duration(c.want)*time.Second {
				t.Errorf("silence = %v, want %d s", got, c.want)
			}
		})
	}
}
