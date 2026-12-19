package account

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"math/rand/v2"
	"strconv"
	"uuid"

	"github.com/MahjongRepository/ronin/backend/lobby/internal/db"
)

const (
	daySeconds                = 86400
	accountSessionIdleSeconds = 30 * daySeconds
	guestSessionIdleSeconds   = 7 * daySeconds
	sessionMaxAgeSeconds      = 90 * daySeconds
	sessionRenewalSeconds     = daySeconds
)

type session struct {
	TokenHash string
	UserID    string
	Username  string
	IsGuest   bool
	CreatedAt float64
	ExpiresAt float64
}

func idleSeconds(isGuest bool) float64 {
	if isGuest {
		return guestSessionIdleSeconds
	}

	return accountSessionIdleSeconds
}

func sessionExpiry(createdAt, now float64, isGuest bool) float64 {
	return min(now+idleSeconds(isGuest), createdAt+sessionMaxAgeSeconds)
}

const selectLiveSessionSQL = "SELECT token_hash, user_id, username, is_guest, created_at, expires_at FROM sessions " +
	"WHERE token_hash = ? AND expires_at > ?"

func (a *Accounts) validSession(ctx context.Context, token string) (*session, error) {
	tokenHash := hashToken(token)
	now := a.now()
	var s session
	err := a.readSession.QueryRowContext(ctx, tokenHash, now).Scan(
		&s.TokenHash, &s.UserID, &s.Username, &s.IsGuest, &s.CreatedAt, &s.ExpiresAt)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}

	if err != nil {
		return nil, fmt.Errorf("read a session: %w", err)
	}

	target := sessionExpiry(s.CreatedAt, now, s.IsGuest)
	renewalDue := s.ExpiresAt < now+idleSeconds(s.IsGuest)-sessionRenewalSeconds
	if target <= s.ExpiresAt || !renewalDue {
		return &s, nil
	}

	extended := false
	err = db.Write(ctx, a.db, func(tx *sql.Tx) error {
		result, execErr := tx.ExecContext(ctx,
			"UPDATE sessions SET expires_at = ? WHERE token_hash = ? AND expires_at > ?", target, tokenHash, now)
		if execErr != nil {
			return execErr
		}

		changed, execErr := result.RowsAffected()
		extended = changed > 0
		return execErr
	})
	if err != nil || !extended {
		return nil, err
	}

	s.ExpiresAt = target
	return &s, nil
}

func purgeAndReplace(ctx context.Context, tx *sql.Tx, now float64, replacingHash string) error {
	_, err := tx.ExecContext(ctx, "DELETE FROM sessions WHERE expires_at <= ?", now)
	if err == nil && replacingHash != "" {
		_, err = tx.ExecContext(ctx, "DELETE FROM sessions WHERE token_hash = ?", replacingHash)
	}

	return err
}

func insertSession(ctx context.Context, tx *sql.Tx, s session) error {
	_, err := tx.ExecContext(ctx,
		"INSERT INTO sessions (token_hash, user_id, username, is_guest, created_at, expires_at) "+
			"VALUES (?, ?, ?, ?, ?, ?)", s.TokenHash, s.UserID, s.Username, s.IsGuest, s.CreatedAt, s.ExpiresAt)
	return err
}

func (a *Accounts) startSession(ctx context.Context, p *Player, replacing string, isNewPlayer bool) (string, error) {
	token, tokenHash := newToken()
	now := a.now()
	replacingHash := hashOptionalToken(replacing)
	err := db.Write(ctx, a.db, func(tx *sql.Tx) error {
		if isNewPlayer {
			if err := insertPlayer(ctx, tx, *p); err != nil {
				return err
			}
		}

		if err := purgeAndReplace(ctx, tx, now, replacingHash); err != nil {
			return err
		}

		return insertSession(ctx, tx, session{
			TokenHash: tokenHash,
			UserID:    p.UserID,
			Username:  p.Username,
			CreatedAt: now,
			ExpiresAt: sessionExpiry(now, now, false),
		})
	})
	if err != nil {
		return "", fmt.Errorf("start a session: %w", err)
	}

	a.revoke(replacingHash)
	return token, nil
}

var errNoGuestName = errors.New("every guest name is held by a live guest session")

func (a *Accounts) startGuestSession(ctx context.Context, replacing string) (string, error) {
	token, tokenHash := newToken()
	now := a.now()
	replacingHash := hashOptionalToken(replacing)
	err := db.Write(ctx, a.db, func(tx *sql.Tx) error {
		if err := purgeAndReplace(ctx, tx, now, replacingHash); err != nil {
			return err
		}

		name, err := pickGuestName(ctx, tx)
		if err != nil {
			return err
		}

		return insertSession(ctx, tx, session{
			TokenHash: tokenHash,
			UserID:    uuid.NewV4().String(),
			Username:  name,
			IsGuest:   true,
			CreatedAt: now,
			ExpiresAt: sessionExpiry(now, now, true),
		})
	})
	if err != nil {
		return "", fmt.Errorf("start a guest session: %w", err)
	}

	a.revoke(replacingHash)
	return token, nil
}

func pickGuestName(ctx context.Context, tx *sql.Tx) (name string, err error) {
	rows, err := tx.QueryContext(ctx, "SELECT username FROM sessions WHERE is_guest = 1")
	if err != nil {
		return "", err
	}
	defer func() { err = errors.Join(err, rows.Close()) }()

	taken := map[string]bool{}
	for rows.Next() {
		var held string
		if err = rows.Scan(&held); err != nil {
			return "", err
		}

		taken[held] = true
	}

	if err = rows.Err(); err != nil {
		return "", err
	}

	var free []string
	for n := firstGuestName; n <= lastGuestName; n++ {
		if candidate := guestNamePrefix + strconv.Itoa(n); !taken[candidate] {
			free = append(free, candidate)
		}
	}

	if len(free) == 0 {
		return "", errNoGuestName
	}

	return free[rand.IntN(len(free))], nil
}

func (a *Accounts) endSession(ctx context.Context, token string) error {
	tokenHash := hashToken(token)
	err := db.Write(ctx, a.db, func(tx *sql.Tx) error {
		_, err := tx.ExecContext(ctx, "DELETE FROM sessions WHERE token_hash = ?", tokenHash)
		return err
	})
	if err != nil {
		return fmt.Errorf("end a session: %w", err)
	}

	a.revoke(tokenHash)
	return nil
}

func hashOptionalToken(token string) string {
	if token == "" {
		return ""
	}

	return hashToken(token)
}

func (a *Accounts) revoke(credentialHash string) {
	if credentialHash != "" {
		a.sockets.closeAll(credentialHash)
	}
}
