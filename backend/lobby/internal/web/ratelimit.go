package web

import (
	"maps"
	"net"
	"net/http"
	"strings"
	"sync"
	"time"
)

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

const fullBucketsPrunedEvery = time.Minute

type KeyedRateLimiter struct {
	mu        sync.Mutex
	perSecond float64
	burst     float64
	buckets   map[string]*TokenBucket
	nextPrune time.Time
}

func NewKeyedRateLimiter(perSecond, burst float64) *KeyedRateLimiter {
	return &KeyedRateLimiter{
		perSecond: perSecond,
		burst:     burst,
		buckets:   map[string]*TokenBucket{},
		nextPrune: time.Now().Add(fullBucketsPrunedEvery),
	}
}

func (l *KeyedRateLimiter) Allow(key string) bool {
	l.mu.Lock()
	defer l.mu.Unlock()

	now := time.Now()
	if !now.Before(l.nextPrune) {
		maps.DeleteFunc(l.buckets, func(_ string, b *TokenBucket) bool { return b.IsFull(now) })
		l.nextPrune = now.Add(fullBucketsPrunedEvery)
	}

	b, ok := l.buckets[key]
	if !ok {
		b = NewTokenBucket(l.perSecond, l.burst, now)
		l.buckets[key] = b
	}

	return b.Allow(now)
}

func ClientIP(r *http.Request) string {
	forwarded := strings.Join(r.Header.Values("X-Forwarded-For"), ", ")
	if forwarded != "" {
		first, _, _ := strings.Cut(forwarded, ",")
		if host := hostOf(strings.TrimSpace(first)); host != "" {
			return host
		}
	}

	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return r.RemoteAddr
	}

	return host
}

func hostOf(hostPort string) string {
	if strings.HasPrefix(hostPort, "[") || strings.Count(hostPort, ":") == 1 {
		if host, _, err := net.SplitHostPort(hostPort); err == nil {
			return host
		}
	}

	return hostPort
}
