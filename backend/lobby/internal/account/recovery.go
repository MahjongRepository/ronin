package account

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"net/http"

	"github.com/MahjongRepository/ronin/backend/lobby/internal/db"
	"github.com/MahjongRepository/ronin/backend/lobby/internal/mail"
	"github.com/MahjongRepository/ronin/backend/lobby/internal/web"
)

const (
	resetLinkLifetimeSeconds = 3600
	accountsPerRecovery      = 5
)

// forgotPassword answers the same whether or not an account confirmed the address, and looks it up only in the
// background, so neither the answer nor its time tells.
func (a *Accounts) forgotPassword(w http.ResponseWriter, r *http.Request) {
	_, fields, ok := a.readCredentials(w, r, "email")
	if !ok {
		return
	}

	address := fields[0]
	if !isEmail(address) {
		web.NoStoreJSON(w, http.StatusBadRequest, web.ErrorAnswer{Error: codeEmailInvalid})
		return
	}

	if !a.mayEmail(r, address) {
		web.NoStoreJSON(w, http.StatusTooManyRequests, web.ErrorAnswer{Error: "email_rate_limited"})
		return
	}

	locale := web.RequestLocale(r)
	queued := a.queueEmail("recovery", func(ctx context.Context) error { return a.sendResetLinks(ctx, address, locale) })
	if !queued {
		web.NoStoreJSON(w, http.StatusServiceUnavailable, web.ErrorAnswer{Error: "email_not_sent"})
		return
	}

	web.NoStoreJSON(w, http.StatusOK, struct{}{})
}

type recoverableAccount struct {
	UserID   string
	Username string
	Address  string
}

func (a *Accounts) recoverableAccounts(ctx context.Context, address string) (found []recoverableAccount, err error) {
	rows, err := a.db.QueryContext(ctx,
		"SELECT players.id, players.username, player_emails.email FROM player_emails "+
			"JOIN players ON players.id = player_emails.user_id "+
			"WHERE player_emails.email = ? COLLATE NOCASE AND player_emails.confirmed_at IS NOT NULL "+
			"ORDER BY player_emails.confirmed_at DESC LIMIT ?", address, accountsPerRecovery)
	if err != nil {
		return nil, fmt.Errorf("find the accounts of an email: %w", err)
	}
	defer func() { err = errors.Join(err, rows.Close()) }()

	for rows.Next() {
		var account recoverableAccount
		err = rows.Scan(&account.UserID, &account.Username, &account.Address)
		if err != nil {
			return nil, fmt.Errorf("read an account of an email: %w", err)
		}

		found = append(found, account)
	}

	return found, rows.Err()
}

func (a *Accounts) sendResetLinks(ctx context.Context, address, locale string) error {
	accounts, err := a.recoverableAccounts(ctx, address)
	if err != nil {
		return err
	}

	var failed error
	for _, account := range accounts {
		failed = errors.Join(failed, a.sendResetLink(ctx, account, locale))
	}

	return failed
}

func (a *Accounts) sendResetLink(ctx context.Context, account recoverableAccount, locale string) error {
	token, tokenHash := newToken()
	now := a.now()
	err := db.Write(ctx, a.db, func(tx *sql.Tx) error {
		_, err := tx.ExecContext(ctx, "DELETE FROM password_resets WHERE expires_at <= ?", now)
		if err != nil {
			return err
		}

		_, err = tx.ExecContext(ctx,
			"INSERT INTO password_resets (token_hash, user_id, email, expires_at) VALUES (?, ?, ?, ?)",
			tokenHash, account.UserID, account.Address, now+resetLinkLifetimeSeconds)
		return err
	})
	if err != nil {
		return fmt.Errorf("save a reset link: %w", err)
	}

	link := a.cfg.PublicOrigin + "/reset-password#" + token
	subject, text, err := a.site.RecoveryEmail(locale, account.Username, link)
	if err != nil {
		return err
	}

	err = a.cfg.SendMail(ctx, mail.Message{To: account.Address, Subject: subject, Text: text})
	if err != nil {
		return fmt.Errorf("send a reset link to %s: %w", account.UserID, err)
	}

	return nil
}

var errResetLinkExpired = errors.New("the reset link no longer works")

type rowQuerier interface {
	QueryRowContext(ctx context.Context, query string, args ...any) *sql.Row
}

func (a *Accounts) accountOfResetLink(ctx context.Context, from rowQuerier, tokenHash string) (userID string, err error) {
	err = from.QueryRowContext(ctx,
		"SELECT password_resets.user_id FROM password_resets "+
			"JOIN player_emails ON player_emails.user_id = password_resets.user_id AND player_emails.email = password_resets.email "+
			"WHERE password_resets.token_hash = ? AND password_resets.expires_at > ? AND player_emails.confirmed_at IS NOT NULL",
		tokenHash, a.now()).Scan(&userID)
	if errors.Is(err, sql.ErrNoRows) {
		return "", errResetLinkExpired
	}

	if err != nil {
		return "", fmt.Errorf("read a reset link: %w", err)
	}

	return userID, nil
}

func (a *Accounts) resetPassword(w http.ResponseWriter, r *http.Request) {
	body, fields, ok := a.readCredentials(w, r, "token", "password", "confirm_password")
	if !ok {
		return
	}

	token, password := fields[0], fields[1]
	if password != fields[2] {
		answerPasswordsMismatch(w)
		return
	}

	err := validatePassword(password)
	if invalid, isAuthError := errors.AsType[*authError](err); isAuthError {
		answerAuthError(w, invalid)
		return
	}

	session, err := a.savePasswordByLink(r, hashToken(token), password)
	switch {
	case errors.Is(err, errResetLinkExpired):
		web.NoStoreJSON(w, http.StatusBadRequest, web.ErrorAnswer{Error: "reset_link_expired"})
	case err != nil:
		a.site.Fail(w, r, err)
	default:
		a.answerSignedIn(w, session, body["next"])
	}
}

// savePasswordByLink uses the link up with every other one of the account, ends all its sessions and starts a new
// one; an API token keeps working.
func (a *Accounts) savePasswordByLink(r *http.Request, tokenHash, password string) (session string, err error) {
	ctx := r.Context()
	userID, err := a.accountOfResetLink(ctx, a.db, tokenHash)
	if err != nil {
		return "", err
	}

	account, err := playerByID(ctx, a.db, userID)
	if err != nil {
		return "", err
	}

	passwordHash, err := hashPassword(password, a.cfg.BcryptCost)
	if err != nil {
		return "", err
	}

	var ended []string
	session, err = a.startSession(ctx, account, a.sessionToken(r), func(tx *sql.Tx) error {
		_, txErr := a.accountOfResetLink(ctx, tx, tokenHash)
		if txErr != nil {
			return txErr
		}

		_, txErr = tx.ExecContext(ctx, "UPDATE players SET password_hash = ? WHERE id = ?", passwordHash, userID)
		if txErr != nil {
			return txErr
		}

		_, txErr = tx.ExecContext(ctx, "DELETE FROM password_resets WHERE user_id = ?", userID)
		if txErr != nil {
			return txErr
		}

		ended, txErr = endSessionsOf(ctx, tx, userID)
		return txErr
	})
	if err != nil {
		return "", err
	}

	for _, sessionHash := range ended {
		a.revoke(sessionHash)
	}

	return session, nil
}

func endSessionsOf(ctx context.Context, tx *sql.Tx, userID string) (tokenHashes []string, err error) {
	rows, err := tx.QueryContext(ctx, "DELETE FROM sessions WHERE user_id = ? RETURNING token_hash", userID)
	if err != nil {
		return nil, err
	}
	defer func() { err = errors.Join(err, rows.Close()) }()

	for rows.Next() {
		var tokenHash string
		err = rows.Scan(&tokenHash)
		if err != nil {
			return nil, err
		}

		tokenHashes = append(tokenHashes, tokenHash)
	}

	return tokenHashes, rows.Err()
}
