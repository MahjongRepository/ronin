package server

import (
	"sync"
	"time"
)

const (
	silenceWorthKeeping = 5 * time.Second
	backlogSettles      = 5 * time.Second
)

// hearing keeps when a peer was last heard. A link that comes back brings what was sent before it
// broke, so a silence that has just ended still counts until the peer was heard for a while.
type hearing struct {
	mu           sync.Mutex
	lastAt       time.Time
	silenceFrom  time.Time
	silenceEnded time.Time
}

func (h *hearing) hear(now time.Time) {
	h.mu.Lock()
	defer h.mu.Unlock()

	if now.Before(h.lastAt) {
		return
	}

	if !h.lastAt.IsZero() && now.Sub(h.lastAt) >= silenceWorthKeeping {
		h.silenceFrom, h.silenceEnded = h.lastAt, now
	}

	h.lastAt = now
}

func (h *hearing) silentSince(now time.Time) time.Time {
	h.mu.Lock()
	defer h.mu.Unlock()

	if !h.silenceEnded.IsZero() && now.Sub(h.silenceEnded) < backlogSettles {
		return h.silenceFrom
	}

	return h.lastAt
}
