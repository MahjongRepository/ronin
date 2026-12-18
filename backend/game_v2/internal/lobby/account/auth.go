package account

import (
	"context"
	"net"
	"net/http"
	"strings"
	"sync"
	"time"
)

const (
	sessionCookieName = "session_id"
	apiKeyHeader      = "X-API-Key"
)

type Principal struct {
	UserID         string
	Username       string
	IsGuest        bool
	IsBot          bool
	ByAPIKey       bool
	CredentialHash string
}

func (a *Accounts) authenticate(ctx context.Context, r *http.Request) (*Principal, error) {
	if token := sessionToken(r); token != "" {
		s, err := a.validSession(ctx, token)
		if err != nil {
			return nil, err
		}

		if s != nil {
			return &Principal{UserID: s.UserID, Username: s.Username, IsGuest: s.IsGuest, CredentialHash: s.TokenHash}, nil
		}
	}

	key := r.Header.Get(apiKeyHeader)
	if key == "" {
		return nil, nil
	}

	p, err := playerByAPIKeyHash(ctx, a.db, hashToken(key))
	if err != nil || p == nil {
		return nil, err
	}

	return &Principal{
		UserID:         p.UserID,
		Username:       p.Username,
		IsBot:          p.AccountType == accountBot,
		ByAPIKey:       true,
		CredentialHash: p.APIKeyHash.String,
	}, nil
}

func sessionToken(r *http.Request) string {
	cookie, err := r.Cookie(sessionCookieName)
	if err != nil {
		return ""
	}

	return cookie.Value
}

func (a *Accounts) accountOf(ctx context.Context, p *Principal) (*Player, error) {
	if p.IsGuest {
		return nil, nil
	}

	return playerByID(ctx, a.db, p.UserID)
}

func clientIP(r *http.Request) string {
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

const (
	guestLoginBurst       = 10
	guestLoginRefillEvery = 360 * time.Second
	rateLimitPruneEvery   = time.Minute
)

type tokenBucket struct {
	tokens     float64
	lastRefill time.Time
}

type keyedRateLimiter struct {
	mu          sync.Mutex
	refillEvery time.Duration
	burst       float64
	buckets     map[string]*tokenBucket
	nextPrune   time.Time
}

func newKeyedRateLimiter(refillEvery time.Duration, burst int) *keyedRateLimiter {
	return &keyedRateLimiter{
		refillEvery: refillEvery,
		burst:       float64(burst),
		buckets:     map[string]*tokenBucket{},
		nextPrune:   time.Now().Add(rateLimitPruneEvery),
	}
}

func (l *keyedRateLimiter) refilled(b *tokenBucket, now time.Time) float64 {
	return min(l.burst, b.tokens+float64(now.Sub(b.lastRefill))/float64(l.refillEvery))
}

func (l *keyedRateLimiter) consume(key string) bool {
	l.mu.Lock()
	defer l.mu.Unlock()

	now := time.Now()
	if !now.Before(l.nextPrune) {
		for k, b := range l.buckets {
			if l.refilled(b, now) >= l.burst {
				delete(l.buckets, k)
			}
		}

		l.nextPrune = now.Add(rateLimitPruneEvery)
	}

	b, ok := l.buckets[key]
	if !ok {
		b = &tokenBucket{tokens: l.burst, lastRefill: now}
		l.buckets[key] = b
	}

	b.tokens = l.refilled(b, now)
	b.lastRefill = now
	if b.tokens < 1 {
		return false
	}

	b.tokens--
	return true
}
