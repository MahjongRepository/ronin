package account

import (
	"context"
	"maps"
	"net"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/MahjongRepository/ronin/backend/game_v2/internal/lobby/web"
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
	guestLoginBurst      = 10
	guestLoginsPerSecond = 1.0 / 360
	rateLimitPruneEvery  = time.Minute
)

type keyedRateLimiter struct {
	mu        sync.Mutex
	perSecond float64
	burst     float64
	buckets   map[string]*web.TokenBucket
	nextPrune time.Time
}

func newKeyedRateLimiter(perSecond, burst float64) *keyedRateLimiter {
	return &keyedRateLimiter{
		perSecond: perSecond,
		burst:     burst,
		buckets:   map[string]*web.TokenBucket{},
		nextPrune: time.Now().Add(rateLimitPruneEvery),
	}
}

func (l *keyedRateLimiter) consume(key string) bool {
	l.mu.Lock()
	defer l.mu.Unlock()

	now := time.Now()
	if !now.Before(l.nextPrune) {
		maps.DeleteFunc(l.buckets, func(_ string, b *web.TokenBucket) bool { return b.IsFull(now) })
		l.nextPrune = now.Add(rateLimitPruneEvery)
	}

	b, ok := l.buckets[key]
	if !ok {
		b = web.NewTokenBucket(l.perSecond, l.burst, now)
		l.buckets[key] = b
	}

	return b.Allow(now)
}
