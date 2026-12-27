package account

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"sync"
)

type socketCloser struct {
	close func()
}

// Sockets holds the closers of the open lobby sockets by the hash of the credential that admitted them, so
// revoking a credential cuts its sockets off. Safe for concurrent use.
type Sockets struct {
	mu           sync.Mutex
	byCredential map[string]map[*socketCloser]struct{}
}

func NewSockets() *Sockets {
	return &Sockets{byCredential: map[string]map[*socketCloser]struct{}{}}
}

// Add holds closeSocket under credentialHash until the returned remove is called.
func (s *Sockets) Add(credentialHash string, closeSocket func()) (remove func()) {
	closer := &socketCloser{close: closeSocket}
	s.mu.Lock()
	defer s.mu.Unlock()

	held := s.byCredential[credentialHash]
	if held == nil {
		held = map[*socketCloser]struct{}{}
		s.byCredential[credentialHash] = held
	}

	held[closer] = struct{}{}
	return func() {
		s.mu.Lock()
		defer s.mu.Unlock()

		delete(s.byCredential[credentialHash], closer)
		if len(s.byCredential[credentialHash]) == 0 {
			delete(s.byCredential, credentialHash)
		}
	}
}

// closeAll calls the closer of every socket credentialHash admitted, outside the lock.
func (s *Sockets) closeAll(credentialHash string) {
	s.mu.Lock()
	held := s.byCredential[credentialHash]
	delete(s.byCredential, credentialHash)
	s.mu.Unlock()

	for closer := range held {
		closer.close()
	}
}

// HoldSocket holds closeSocket under p's credential until remove is called, then reads the credential
// again: a revocation that committed before the hold answers live false, one after it calls closeSocket.
func (a *Accounts) HoldSocket(ctx context.Context, p *Principal, closeSocket func()) (remove func(), live bool, err error) {
	remove = a.sockets.Add(p.CredentialHash, closeSocket)
	err = requireLiveCredential(ctx, a.db, p)
	if errors.Is(err, errCredentialRevoked) {
		return remove, false, nil
	}

	return remove, err == nil, err
}

var errCredentialRevoked = errors.New("the request's credential was revoked")

type rowQuerier interface {
	QueryRowContext(ctx context.Context, query string, args ...any) *sql.Row
}

// requireLiveCredential reads p's credential again, for a request that did slow work since it was authenticated.
func requireLiveCredential(ctx context.Context, from rowQuerier, p *Principal) error {
	query := "SELECT 1 FROM sessions WHERE token_hash = ?"
	if p.ByAPIKey {
		query = "SELECT 1 FROM players WHERE api_key_hash = ?"
	}

	var found int
	err := from.QueryRowContext(ctx, query, p.CredentialHash).Scan(&found)
	if errors.Is(err, sql.ErrNoRows) {
		return errCredentialRevoked
	}

	if err != nil {
		return fmt.Errorf("read a credential again: %w", err)
	}

	return nil
}
