package account

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"net/http"
	"regexp"
	"slices"
	"strings"

	"github.com/MahjongRepository/ronin/backend/lobby/internal/db"
	"github.com/MahjongRepository/ronin/backend/lobby/internal/web"
)

const (
	emailMaxLength                  = 254
	confirmationLinkLifetimeSeconds = daySeconds

	emailsPerClientBurst      = 10
	emailsPerClientPerSecond  = 1.0 / 360
	emailsPerAddressBurst     = 5
	emailsPerAddressPerSecond = 1.0 / 3600

	passwordTriesBurst     = 5
	passwordTriesPerSecond = 1.0 / 60

	emailsQueued = 32
	emailSenders = 8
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
	LinkHash      sql.NullString
	LinkExpiresAt sql.NullFloat64
}

func (e *savedEmail) address() string {
	if e == nil {
		return ""
	}

	return e.Address
}

func (e *savedEmail) confirmed() bool {
	return e != nil && e.Confirmed
}

func (e *savedEmail) awaitsConfirmationAt(now float64) bool {
	return !e.Confirmed && e.LinkHash.Valid && e.LinkExpiresAt.Float64 > now
}

const selectEmailSQL = "SELECT email, confirmed_at IS NOT NULL, link_hash, link_expires_at " +
	"FROM player_emails WHERE user_id = ?"

func scanEmail(row *sql.Row) (*savedEmail, error) {
	var e savedEmail
	err := row.Scan(&e.Address, &e.Confirmed, &e.LinkHash, &e.LinkExpiresAt)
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

type linkRequest struct {
	UserID   string
	Username string
	Address  string
	Locale   string
}

func (a *Accounts) sendConfirmationLink(ctx context.Context, to linkRequest) (linkHash string, err error) {
	token, linkHash := newToken()
	message, err := a.site.ConfirmationEmail(to.Locale, to.Username, a.cfg.PublicOrigin+"/confirm-email#"+token)
	if err != nil {
		return "", err
	}

	message.To = to.Address
	err = a.cfg.SendMail(ctx, message)
	if err != nil {
		return "", fmt.Errorf("send a confirmation link: %w", err)
	}

	return linkHash, nil
}

func (a *Accounts) mayEmail(r *http.Request, address string) bool {
	return a.emailsByClient.consume(clientIP(r)) && a.emailsByAddress.consume(mailbox(address))
}

// mailbox names every spelling of an address that reaches one inbox the same, for rate limits only.
func mailbox(address string) string {
	local, domain, _ := strings.Cut(strings.ToLower(address), "@")
	local, _, _ = strings.Cut(local, "+")
	if domain == "gmail.com" || domain == "googlemail.com" {
		return strings.ReplaceAll(local, ".", "") + "@gmail.com"
	}

	return local + "@" + domain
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

func (a *Accounts) queueRegistrationLink(r *http.Request, request linkRequest) {
	if a.mayEmail(r, request.Address) {
		a.queueEmail("registration", func(ctx context.Context) error { return a.sendRegistrationLink(ctx, request) })
	}
}

// Loops answers several senders of one queue, so no email waits for another and its delay tells nothing about it.
func (a *Accounts) Loops() []func(context.Context) {
	return slices.Repeat([]func(context.Context){a.sendQueuedEmails}, emailSenders)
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

func (a *Accounts) sendRegistrationLink(ctx context.Context, request linkRequest) error {
	saved, err := a.emailOf(ctx, request.UserID)
	if err != nil {
		return err
	}

	if saved == nil || saved.Address != request.Address || saved.Confirmed || saved.LinkHash.Valid {
		return nil
	}

	linkHash, err := a.sendConfirmationLink(ctx, request)
	if err != nil {
		return err
	}

	return a.writeEmail(context.WithoutCancel(ctx), "save a registration email's link",
		"UPDATE player_emails SET link_hash = ?, link_expires_at = ? "+
			"WHERE user_id = ? AND email = ? AND confirmed_at IS NULL AND link_hash IS NULL",
		linkHash, a.now()+confirmationLinkLifetimeSeconds, request.UserID, request.Address)
}

type emailAnswer struct {
	HasAccount bool    `json:"has_account"`
	Username   string  `json:"username"`
	Email      *string `json:"email"`
	Confirmed  bool    `json:"confirmed"`
	LinkSent   bool    `json:"link_sent"`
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
		answer.LinkSent = saved.awaitsConfirmationAt(a.now())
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
func (a *Accounts) accountForEmail(w http.ResponseWriter, r *http.Request, p *Principal) (*Player, jsonBody, bool) {
	if refuseAPIKey(w, p) {
		return nil, nil, false
	}

	body, account, ok := a.accountForSetting(w, r, p)
	if !ok {
		return nil, nil, false
	}

	if body["username"] != account.Username {
		web.NoStoreJSON(w, http.StatusConflict, web.ErrorAnswer{Error: "account_changed"})
		return nil, nil, false
	}

	return account, body, true
}

func (a *Accounts) refuseWithoutPassword(w http.ResponseWriter, account *Player, body jsonBody) bool {
	if !a.passwordTries.consume(account.UserID) {
		web.NoStoreJSON(w, http.StatusTooManyRequests, web.ErrorAnswer{Error: "password_rate_limited"})
		return true
	}

	password, _ := body["password"].(string)
	if !passwordMatches(account, password) {
		web.NoStoreJSON(w, http.StatusBadRequest, web.ErrorAnswer{Error: "wrong_password"})
		return true
	}

	return false
}

// setEmail sends a link to the address and only then saves it, so a failed send keeps the saved one; the
// address already saved and unconfirmed gets a new link. Replacing a confirmed address takes the password.
func (a *Accounts) setEmail(w http.ResponseWriter, r *http.Request, p *Principal) {
	account, body, ok := a.accountForEmail(w, r, p)
	if !ok {
		return
	}

	address, _ := body["email"].(string)
	if !isEmail(address) {
		web.NoStoreJSON(w, http.StatusBadRequest, web.ErrorAnswer{Error: codeEmailInvalid})
		return
	}

	saved, err := a.emailOf(r.Context(), account.UserID)
	if err != nil {
		a.site.Fail(w, r, err)
		return
	}

	if saved.confirmed() && saved.Address == address {
		a.answerEmail(w, r, p)
		return
	}

	if saved.confirmed() && a.refuseWithoutPassword(w, account, body) {
		return
	}

	if !a.mayEmail(r, address) {
		web.NoStoreJSON(w, http.StatusTooManyRequests, web.ErrorAnswer{Error: "email_rate_limited"})
		return
	}

	ctx := context.WithoutCancel(r.Context())
	linkHash, err := a.sendConfirmationLink(ctx, linkRequest{
		UserID: account.UserID, Username: account.Username, Address: address, Locale: web.RequestLocale(r),
	})
	if err != nil {
		a.logger.Error("confirmation link not sent", "user_id", account.UserID, "error", err)
		web.NoStoreJSON(w, http.StatusBadGateway, web.ErrorAnswer{Error: "email_not_sent"})
		return
	}

	a.answerEmailChange(w, r, p, saved, func(tx *sql.Tx) error {
		_, err := tx.ExecContext(ctx,
			"INSERT OR REPLACE INTO player_emails (user_id, email, link_hash, link_expires_at) VALUES (?, ?, ?, ?)",
			account.UserID, address, linkHash, a.now()+confirmationLinkLifetimeSeconds)
		return err
	})
}

// removeEmail takes the password for a confirmed address, which recovers the account, and removes nothing when
// the page showed another address than the one saved by now.
func (a *Accounts) removeEmail(w http.ResponseWriter, r *http.Request, p *Principal) {
	account, body, ok := a.accountForEmail(w, r, p)
	if !ok {
		return
	}

	saved, err := a.emailOf(r.Context(), account.UserID)
	if err != nil {
		a.site.Fail(w, r, err)
		return
	}

	if body["email"] != saved.address() {
		a.answerEmail(w, r, p)
		return
	}

	if saved.confirmed() && a.refuseWithoutPassword(w, account, body) {
		return
	}

	a.answerEmailChange(w, r, p, saved, func(tx *sql.Tx) error {
		_, err := tx.ExecContext(r.Context(), "DELETE FROM player_emails WHERE user_id = ?", account.UserID)
		return err
	})
}

func (a *Accounts) answerEmailChange(
	w http.ResponseWriter, r *http.Request, p *Principal, before *savedEmail, change func(tx *sql.Tx) error,
) {
	changed, err := a.changeEmail(context.WithoutCancel(r.Context()), p, before, change)
	if errors.Is(err, errCredentialRevoked) {
		unauthenticatedJSON(w, r)
		return
	}

	if err != nil {
		a.site.Fail(w, r, err)
		return
	}

	if changed && before.confirmed() {
		locale := web.RequestLocale(r)
		a.queueEmail("change notice", func(ctx context.Context) error {
			return a.sendChangeNotice(ctx, before.Address, p.Username, locale)
		})
	}

	a.answerEmail(w, r, p)
}

// changeEmail changes nothing when the saved address is no longer the one in before or was confirmed meanwhile,
// and fails when a password reset ended p's session since the request began.
func (a *Accounts) changeEmail(ctx context.Context, p *Principal, before *savedEmail, change func(tx *sql.Tx) error) (changed bool, err error) {
	err = db.Write(ctx, a.db, func(tx *sql.Tx) error {
		txErr := requireLiveCredential(ctx, tx, p)
		if txErr != nil {
			return txErr
		}

		current, txErr := scanEmail(tx.QueryRowContext(ctx, selectEmailSQL, p.UserID))
		if txErr != nil {
			return txErr
		}

		if current.address() != before.address() || current.confirmed() != before.confirmed() {
			return nil
		}

		_, txErr = tx.ExecContext(ctx, "DELETE FROM password_resets WHERE user_id = ?", p.UserID)
		if txErr != nil {
			return txErr
		}

		changed = true
		return change(tx)
	})
	if err != nil {
		return false, fmt.Errorf("change an email: %w", err)
	}

	return changed, nil
}

func (a *Accounts) sendChangeNotice(ctx context.Context, address, username, locale string) error {
	message, err := a.site.EmailChangedEmail(locale, username, a.cfg.PublicOrigin+"/settings?tab=account")
	if err != nil {
		return err
	}

	message.To = address
	err = a.cfg.SendMail(ctx, message)
	if err != nil {
		return fmt.Errorf("send a notice of a changed email: %w", err)
	}

	return nil
}

type confirmedEmailAnswer struct {
	Username string `json:"username"`
	Email    string `json:"email"`
}

// confirmEmail asks for no session, since a mail app often opens the link in another browser, and answers the same
// when a link is opened again.
func (a *Accounts) confirmEmail(w http.ResponseWriter, r *http.Request) {
	_, fields, ok := a.readCredentials(w, r, "token")
	if !ok {
		return
	}

	confirmed, err := a.confirmEmailByLink(r.Context(), hashToken(fields[0]))
	switch {
	case errors.Is(err, sql.ErrNoRows):
		web.NoStoreJSON(w, http.StatusBadRequest, web.ErrorAnswer{Error: "email_link_expired"})
	case err != nil:
		a.site.Fail(w, r, err)
	default:
		web.NoStoreJSON(w, http.StatusOK, confirmed)
	}
}

func (a *Accounts) confirmEmailByLink(ctx context.Context, linkHash string) (confirmed confirmedEmailAnswer, err error) {
	now := a.now()
	err = db.Write(ctx, a.db, func(tx *sql.Tx) error {
		var userID string
		txErr := tx.QueryRowContext(ctx, "UPDATE player_emails SET confirmed_at = COALESCE(confirmed_at, ?) "+
			"WHERE link_hash = ? AND link_expires_at > ? RETURNING user_id, email", now, linkHash, now).
			Scan(&userID, &confirmed.Email)
		if txErr != nil {
			return txErr
		}

		return tx.QueryRowContext(ctx, "SELECT username FROM players WHERE id = ?", userID).Scan(&confirmed.Username)
	})
	if err != nil {
		return confirmedEmailAnswer{}, fmt.Errorf("confirm an email: %w", err)
	}

	return confirmed, nil
}
