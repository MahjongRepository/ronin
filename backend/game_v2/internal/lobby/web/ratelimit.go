package web

import "time"

// TokenBucket refills perSecond tokens a second up to burst; not safe for concurrent use.
type TokenBucket struct {
	perSecond  float64
	burst      float64
	tokens     float64
	lastRefill time.Time
}

func NewTokenBucket(perSecond, burst float64, now time.Time) *TokenBucket {
	return &TokenBucket{perSecond: perSecond, burst: burst, tokens: burst, lastRefill: now}
}

func (b *TokenBucket) refill(now time.Time) {
	b.tokens = min(b.burst, b.tokens+now.Sub(b.lastRefill).Seconds()*b.perSecond)
	b.lastRefill = now
}

func (b *TokenBucket) Allow(now time.Time) bool {
	b.refill(now)
	if b.tokens < 1 {
		return false
	}

	b.tokens--
	return true
}

func (b *TokenBucket) IsFull(now time.Time) bool {
	b.refill(now)
	return b.tokens >= b.burst
}
