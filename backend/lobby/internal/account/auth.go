package account

import (
	"context"
	"net/http"
)

const (
	apiKeyHeader = "X-API-Key"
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
	if token := a.sessionToken(r); token != "" {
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

func (a *Accounts) sessionToken(r *http.Request) string {
	cookie, err := r.Cookie(a.cfg.SessionCookie)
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

const (
	guestLoginBurst      = 10
	guestLoginsPerSecond = 1.0 / 360
)
