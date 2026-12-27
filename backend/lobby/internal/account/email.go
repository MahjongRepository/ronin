package account

import (
	"context"
	"crypto/rand"
	"crypto/subtle"
	"database/sql"
	"errors"
	"fmt"
	"math/big"
	"net/http"
	"regexp"
	"strings"

	"github.com/MahjongRepository/ronin/backend/lobby/internal/db"
	"github.com/MahjongRepository/ronin/backend/lobby/internal/mail"
	"github.com/MahjongRepository/ronin/backend/lobby/internal/web"
)

const (
	emailMaxLength           = 254
	emailCodeDigits          = 6
	emailCodeMaxAttempts     = 5
	emailCodeLifetimeSeconds = daySeconds

	emailsPerClientBurst      = 10
	emailsPerClientPerSecond  = 1.0 / 360
	emailsPerAddressBurst     = 5
	emailsPerAddressPerSecond = 1.0 / 3600

	emailsQueued = 32
)

var emailPattern = regexp.MustCompile(
	"^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]*[a-zA-Z0-9])?(?:\\.[a-zA-Z0-9](?:[a-zA-Z0-9-]*[a-zA-Z0-9])?)+$")

func isEmail(address string) bool {
	return len(address) <= emailMaxLength && emailPattern.MatchString(address)
}

func validateOptionalEmail(address string) error {
	if address != "" && !isEmail(address) {
		return newAuthError(codeEmailInvalid, nil)
	}

	return nil
}

type savedEmail struct {
	Address       string
	Confirmed     bool
	CodeHash      sql.NullString
	CodeExpiresAt sql.NullFloat64
	CodeAttempts  int
}

func (e *savedEmail) address() string {
	if e == nil {
		return ""
	}

	return e.Address
}

func (e *savedEmail) codeWorksAt(now float64) bool {
	return e.CodeHash.Valid && e.CodeExpiresAt.Float64 > now
}

const selectEmailSQL = "SELECT email, confirmed_at IS NOT NULL, code_hash, code_expires_at, code_attempts " +
	"FROM player_emails WHERE user_id = ?"

func scanEmail(row *sql.Row) (*savedEmail, error) {
	var e savedEmail
	err := row.Scan(&e.Address, &e.Confirmed, &e.CodeHash, &e.CodeExpiresAt, &e.CodeAttempts)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}

	if err != nil {
		return nil, fmt.Errorf("read an email: %w", err)
	}

	return &e, nil
}

func (a *Accounts) emailOf(ctx context.Context, userID string) (*savedEmail, error) {
	return scanEmail(a.db.QueryRowContext(ctx, selectEmailSQL, userID))
}

func insertUnconfirmedEmail(ctx context.Context, tx *sql.Tx, userID, address string) error {
	_, err := tx.ExecContext(ctx, "INSERT INTO player_emails (user_id, email) VALUES (?, ?)", userID, address)
	if err != nil {
		return fmt.Errorf("insert an email: %w", err)
	}

	return nil
}

func (a *Accounts) writeEmail(ctx context.Context, action, query string, args ...any) error {
	err := db.Write(ctx, a.db, func(tx *sql.Tx) error {
		_, err := tx.ExecContext(ctx, query, args...)
		return err
	})
	if err != nil {
		return fmt.Errorf("%s: %w", action, err)
	}

	return nil
}

type codeRequest struct {
	UserID   string
	Username string
	Address  string
	Locale   string
}

func (a *Accounts) sendEmailCode(ctx context.Context, to codeRequest) (codeHash string, err error) {
	limit := new(big.Int).Exp(big.NewInt(10), big.NewInt(emailCodeDigits), nil)
	number, err := rand.Int(rand.Reader, limit)
	if err != nil {
		return "", fmt.Errorf("draw an email code: %w", err)
	}

	code := fmt.Sprintf("%0*d", emailCodeDigits, number)
	subject, text, err := a.site.ConfirmationEmail(to.Locale, to.Username, code)
	if err != nil {
		return "", err
	}

	err = a.cfg.SendMail(ctx, mail.Message{To: to.Address, Subject: subject, Text: text})
	if err != nil {
		return "", fmt.Errorf("send an email code: %w", err)
	}

	return hashToken(code), nil
}

func (a *Accounts) mayEmail(r *http.Request, address string) bool {
	return a.emailsByClient.consume(clientIP(r)) && a.emailsByAddress.consume(strings.ToLower(address))
}

type queuedEmail struct {
	purpose string
	send    func(ctx context.Context) error
}

func (a *Accounts) queueEmail(purpose string, send func(ctx context.Context) error) bool {
	select {
	case a.queuedEmails <- queuedEmail{purpose: purpose, send: send}:
		return true
	default:
		a.logger.Error("email dropped: the queue is full", "purpose", purpose)
		return false
	}
}

func (a *Accounts) queueRegistrationCode(r *http.Request, request codeRequest) {
	if a.mayEmail(r, request.Address) {
		a.queueEmail("registration", func(ctx context.Context) error { return a.sendRegistrationCode(ctx, request) })
	}
}

func (a *Accounts) Loops() []func(context.Context) {
	return []func(context.Context){a.sendQueuedEmails}
}

func (a *Accounts) sendQueuedEmails(ctx context.Context) {
	for {
		select {
		case <-ctx.Done():
			return
		case email := <-a.queuedEmails:
			err := email.send(ctx)
			if err != nil {
				a.logger.Error("queued email not sent", "purpose", email.purpose, "error", err)
			}
		}
	}
}

func (a *Accounts) sendRegistrationCode(ctx context.Context, request codeRequest) error {
	saved, err := a.emailOf(ctx, request.UserID)
	if err != nil {
		return err
	}

	if saved == nil || saved.Address != request.Address || saved.Confirmed || saved.CodeHash.Valid {
		return nil
	}

	codeHash, err := a.sendEmailCode(ctx, request)
	if err != nil {
		return err
	}

	return a.writeEmail(context.WithoutCancel(ctx), "save a registration email's code",
		"UPDATE player_emails SET code_hash = ?, code_expires_at = ?, code_attempts = 0 "+
			"WHERE user_id = ? AND email = ? AND confirmed_at IS NULL AND code_hash IS NULL",
		codeHash, a.now()+emailCodeLifetimeSeconds, request.UserID, request.Address)
}

type emailAnswer struct {
	HasAccount bool    `json:"has_account"`
	Username   string  `json:"username"`
	Email      *string `json:"email"`
	Confirmed  bool    `json:"confirmed"`
	CodeSent   bool    `json:"code_sent"`
}

func (a *Accounts) answerEmail(w http.ResponseWriter, r *http.Request, p *Principal) {
	saved, err := a.emailOf(r.Context(), p.UserID)
	if err != nil {
		a.site.Fail(w, r, err)
		return
	}

	answer := emailAnswer{HasAccount: true, Username: p.Username}
	if saved != nil {
		answer.Email = &saved.Address
		answer.Confirmed = saved.Confirmed
		answer.CodeSent = saved.codeWorksAt(a.now())
	}

	web.NoStoreJSON(w, http.StatusOK, answer)
}

func refuseAPIKey(w http.ResponseWriter, p *Principal) bool {
	if !p.ByAPIKey {
		return false
	}

	web.NoStoreJSON(w, http.StatusForbidden, web.ErrorAnswer{Error: "session_required"})
	return true
}

func (a *Accounts) email(w http.ResponseWriter, r *http.Request, p *Principal) {
	if refuseAPIKey(w, p) {
		return
	}

	if p.IsGuest {
		web.NoStoreJSON(w, http.StatusOK, emailAnswer{})
		return
	}

	a.answerEmail(w, r, p)
}

// accountForEmail refuses a request made for another account than the one signed in now: a page left open while
// the browser logged in to a second account would otherwise change the second one's address.
func (a *Accounts) accountForEmail(w http.ResponseWriter, r *http.Request, p *Principal, fields ...string) (*Player, []string, bool) {
	if refuseAPIKey(w, p) {
		return nil, nil, false
	}

	body, account, ok := a.accountForSetting(w, r, p)
	if !ok {
		return nil, nil, false
	}

	values, ok := body.strings(append(fields, "username")...)
	if !ok {
		web.NoStoreJSON(w, http.StatusBadRequest, web.ErrorAnswer{Error: "invalid_body"})
		return nil, nil, false
	}

	if values[len(fields)] != account.Username {
		web.NoStoreJSON(w, http.StatusConflict, web.ErrorAnswer{Error: "account_changed"})
		return nil, nil, false
	}

	return account, values, true
}

// setEmail sends a code to the address and only then saves it, so a failed send keeps the saved one; the
// address already saved and unconfirmed gets a new code.
func (a *Accounts) setEmail(w http.ResponseWriter, r *http.Request, p *Principal) {
	account, values, ok := a.accountForEmail(w, r, p, "email")
	if !ok {
		return
	}

	address := values[0]
	if !isEmail(address) {
		web.NoStoreJSON(w, http.StatusBadRequest, web.ErrorAnswer{Error: codeEmailInvalid})
		return
	}

	saved, err := a.emailOf(r.Context(), account.UserID)
	if err != nil {
		a.site.Fail(w, r, err)
		return
	}

	if saved != nil && saved.Confirmed && saved.Address == address {
		a.answerEmail(w, r, p)
		return
	}

	if !a.mayEmail(r, address) {
		web.NoStoreJSON(w, http.StatusTooManyRequests, web.ErrorAnswer{Error: "email_rate_limited"})
		return
	}

	ctx := context.WithoutCancel(r.Context())
	codeHash, err := a.sendEmailCode(ctx, codeRequest{
		UserID: account.UserID, Username: account.Username, Address: address, Locale: web.RequestLocale(r),
	})
	if err != nil {
		a.logger.Error("email code not sent", "user_id", account.UserID, "error", err)
		web.NoStoreJSON(w, http.StatusBadGateway, web.ErrorAnswer{Error: "email_not_sent"})
		return
	}

	err = a.replaceEmail(ctx, account.UserID, saved, address, codeHash)
	if err != nil {
		a.site.Fail(w, r, err)
		return
	}

	a.answerEmail(w, r, p)
}

// replaceEmail changes nothing when the saved address is no longer the one in before, or was confirmed meanwhile.
func (a *Accounts) replaceEmail(ctx context.Context, userID string, before *savedEmail, address, codeHash string) error {
	err := db.Write(ctx, a.db, func(tx *sql.Tx) error {
		current, err := scanEmail(tx.QueryRowContext(ctx, selectEmailSQL, userID))
		if err != nil {
			return err
		}

		if current.address() != before.address() || current != nil && current.Confirmed && current.Address == address {
			return nil
		}

		_, err = tx.ExecContext(ctx,
			"INSERT OR REPLACE INTO player_emails (user_id, email, code_hash, code_expires_at) VALUES (?, ?, ?, ?)",
			userID, address, codeHash, a.now()+emailCodeLifetimeSeconds)
		return err
	})
	if err != nil {
		return fmt.Errorf("save an email: %w", err)
	}

	return nil
}

func (a *Accounts) removeEmail(w http.ResponseWriter, r *http.Request, p *Principal) {
	account, _, ok := a.accountForEmail(w, r, p)
	if !ok {
		return
	}

	err := a.writeEmail(r.Context(), "remove an email", "DELETE FROM player_emails WHERE user_id = ?", account.UserID)
	if err != nil {
		a.site.Fail(w, r, err)
		return
	}

	a.answerEmail(w, r, p)
}

func (a *Accounts) confirmEmail(w http.ResponseWriter, r *http.Request, p *Principal) {
	account, values, ok := a.accountForEmail(w, r, p, "code")
	if !ok {
		return
	}

	refusal, err := a.tryEmailCode(r.Context(), account.UserID, values[0])
	switch {
	case err != nil:
		a.site.Fail(w, r, err)
	case refusal != "":
		web.NoStoreJSON(w, http.StatusBadRequest, web.ErrorAnswer{Error: refusal})
	default:
		a.answerEmail(w, r, p)
	}
}

const (
	refusalCodeWrong   = "email_code_wrong"
	refusalCodeExpired = "email_code_expired"
)

func (a *Accounts) tryEmailCode(ctx context.Context, userID, code string) (refusal string, err error) {
	now := a.now()
	err = db.Write(ctx, a.db, func(tx *sql.Tx) error {
		saved, txErr := scanEmail(tx.QueryRowContext(ctx, selectEmailSQL, userID))
		if txErr != nil {
			return txErr
		}

		switch {
		case saved != nil && saved.Confirmed:
			return nil
		case saved == nil || !saved.codeWorksAt(now):
			refusal = refusalCodeExpired
			return nil
		case subtle.ConstantTimeCompare([]byte(hashToken(code)), []byte(saved.CodeHash.String)) == 1:
			_, txErr = tx.ExecContext(ctx, "UPDATE player_emails SET confirmed_at = ?, code_hash = NULL, "+
				"code_expires_at = NULL, code_attempts = 0 WHERE user_id = ?", now, userID)
			return txErr
		case saved.CodeAttempts+1 >= emailCodeMaxAttempts:
			refusal = refusalCodeExpired
			_, txErr = tx.ExecContext(ctx, "UPDATE player_emails SET code_hash = NULL, code_expires_at = NULL, "+
				"code_attempts = 0 WHERE user_id = ?", userID)
			return txErr
		default:
			refusal = refusalCodeWrong
			_, txErr = tx.ExecContext(ctx, "UPDATE player_emails SET code_attempts = code_attempts + 1 WHERE user_id = ?", userID)
			return txErr
		}
	})
	if err != nil {
		return "", fmt.Errorf("try an email code: %w", err)
	}

	return refusal, nil
}
