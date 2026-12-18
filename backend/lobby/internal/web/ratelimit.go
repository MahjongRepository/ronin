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

func (b *TokenBucket) tokensAt(now time.Time) float64 {
	return min(b.burst, b.tokens+now.Sub(b.lastRefill).Seconds()*b.perSecond)
}

func (b *TokenBucket) Allow(now time.Time) bool {
	b.tokens, b.lastRefill = b.tokensAt(now), now
	if b.tokens < 1 {
		return false
	}

	b.tokens--
	return true
}

func (b *TokenBucket) IsFull(now time.Time) bool {
	return b.tokensAt(now) >= b.burst
}
