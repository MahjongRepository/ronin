package account

import (
	"bytes"
	"cmp"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"unicode"
	"uuid"

	"github.com/MahjongRepository/ronin/backend/internal/character"
	"github.com/MahjongRepository/ronin/backend/lobby/internal/db"
	"github.com/MahjongRepository/ronin/backend/lobby/internal/web"
)

type jsonBody map[string]any

func readJSONObject(w http.ResponseWriter, r *http.Request) (jsonBody, bool) {
	raw, ok := web.ReadBody(w, r)
	if !ok {
		return nil, false
	}

	decoder := json.NewDecoder(bytes.NewReader(raw))
	decoder.UseNumber()
	var body jsonBody
	if decoder.Decode(&body) != nil || body == nil || !errors.Is(decoder.Decode(&struct{}{}), io.EOF) {
		web.NoStoreJSON(w, http.StatusBadRequest, web.ErrorAnswer{Error: "invalid_body"})
		return nil, false
	}

	return body, true
}

func (b jsonBody) strings(fields ...string) ([]string, bool) {
	values := make([]string, 0, len(fields))
	for _, field := range fields {
		value, ok := b[field].(string)
		if !ok {
			return nil, false
		}

		values = append(values, value)
	}

	return values, true
}

func (b jsonBody) integers(field string) ([]int, bool) {
	values, ok := b[field].([]any)
	if !ok {
		return nil, false
	}

	integers := make([]int, 0, len(values))
	for _, value := range values {
		number, _ := value.(json.Number)
		integer, err := strconv.Atoi(string(number))
		if err != nil {
			return nil, false
		}

		integers = append(integers, integer)
	}

	return integers, true
}

func (b jsonBody) stringList(field string) ([]string, bool) {
	values, ok := b[field].([]any)
	if !ok {
		return nil, false
	}

	list := make([]string, 0, len(values))
	for _, value := range values {
		text, ok := value.(string)
		if !ok {
			return nil, false
		}

		list = append(list, text)
	}

	return list, true
}

func (a *Accounts) readCredentials(w http.ResponseWriter, r *http.Request, fields ...string) (jsonBody, []string, bool) {
	body, ok := readJSONObject(w, r)
	if !ok {
		return nil, nil, false
	}

	values, ok := body.strings(fields...)
	if !ok {
		web.NoStoreJSON(w, http.StatusBadRequest, web.ErrorAnswer{Error: "invalid_body"})
		return nil, nil, false
	}

	if !web.ValidCSRF(r, "") {
		a.site.RejectCSRF(w, r)
		return nil, nil, false
	}

	return body, values, true
}

func nextPath(value any) string {
	path, ok := value.(string)
	if !ok || !strings.HasPrefix(path, "/") || strings.HasPrefix(path, "//") || strings.Contains(path, `\`) {
		return "/"
	}

	for _, r := range path {
		if !unicode.IsPrint(r) {
			return "/"
		}
	}

	return path
}

type authErrorAnswer struct {
	Error  string         `json:"error"`
	Code   string         `json:"code"`
	Params map[string]any `json:"params"`
	Field  *string        `json:"field"`
}

func answerAuthError(w http.ResponseWriter, invalid *authError) {
	web.NoStoreJSON(w, http.StatusBadRequest, authErrorAnswer{
		Error:  "auth_error",
		Code:   invalid.Code,
		Params: invalid.Params,
		Field:  invalid.field(),
	})
}

type nextAnswer struct {
	Next string `json:"next"`
}

func (a *Accounts) answerSignedIn(w http.ResponseWriter, token string, next any) {
	http.SetCookie(w, &http.Cookie{
		Name:     a.cfg.SessionCookie,
		Value:    token,
		Path:     "/",
		MaxAge:   sessionMaxAgeSeconds,
		HttpOnly: true,
		Secure:   a.cfg.CookieSecure,
		SameSite: http.SameSiteLaxMode,
	})
	web.NoStoreJSON(w, http.StatusOK, nextAnswer{Next: nextPath(next)})
}

func (a *Accounts) login(w http.ResponseWriter, r *http.Request) {
	body, credentials, ok := a.readCredentials(w, r, "username", "password")
	if !ok {
		return
	}

	p, err := playerByUsername(r.Context(), a.db, credentials[0])
	if err != nil {
		a.site.Fail(w, r, err)
		return
	}

	if p == nil || p.AccountType == accountBot || !passwordMatches(p, credentials[1]) {
		answerAuthError(w, newAuthError(codeWrongCredentials, nil))
		return
	}

	token, err := a.startSession(r.Context(), p, a.sessionToken(r), func(tx *sql.Tx) error {
		return requireUnchangedPassword(r.Context(), tx, p)
	})
	if invalid, isAuthError := errors.AsType[*authError](err); isAuthError {
		answerAuthError(w, invalid)
		return
	}

	if err != nil {
		a.site.Fail(w, r, err)
		return
	}

	a.answerSignedIn(w, token, body["next"])
}

// requireUnchangedPassword refuses a login whose password a reset replaced while it was being checked.
func requireUnchangedPassword(ctx context.Context, tx *sql.Tx, p *Player) error {
	var unchanged bool
	err := tx.QueryRowContext(ctx, "SELECT password_hash = ? FROM players WHERE id = ?", p.PasswordHash, p.UserID).Scan(&unchanged)
	if err != nil {
		return fmt.Errorf("read a password again: %w", err)
	}

	if !unchanged {
		return newAuthError(codeWrongCredentials, nil)
	}

	return nil
}

type mismatchAnswer struct {
	Error string `json:"error"`
	Field string `json:"field"`
}

func answerPasswordsMismatch(w http.ResponseWriter) {
	web.NoStoreJSON(w, http.StatusBadRequest, mismatchAnswer{Error: "passwords_mismatch", Field: "confirm_password"})
}

func (a *Accounts) register(w http.ResponseWriter, r *http.Request) {
	body, credentials, ok := a.readCredentials(w, r, "username", "password", "confirm_password")
	if !ok {
		return
	}

	username, password := credentials[0], credentials[1]
	if password != credentials[2] {
		answerPasswordsMismatch(w)
		return
	}

	email, isText := body["email"].(string)
	if !isText && body["email"] != nil {
		web.NoStoreJSON(w, http.StatusBadRequest, web.ErrorAnswer{Error: "invalid_body"})
		return
	}

	if err := cmp.Or(validateUsername(username), validatePassword(password), validateOptionalEmail(email)); err != nil {
		invalid, isAuthError := errors.AsType[*authError](err)
		if !isAuthError {
			a.site.Fail(w, r, err)
			return
		}

		answerAuthError(w, invalid)
		return
	}

	existing, err := playerByUsername(r.Context(), a.db, username)
	if err != nil {
		a.site.Fail(w, r, err)
		return
	}

	if existing != nil {
		answerAuthError(w, newAuthError(codeUsernameTaken, map[string]any{"username": username}))
		return
	}

	passwordHash, err := hashPassword(password, a.cfg.BcryptCost)
	if err != nil {
		a.site.Fail(w, r, err)
		return
	}

	p := &Player{
		UserID:       uuid.NewV4().String(),
		Username:     username,
		PasswordHash: sql.NullString{String: passwordHash, Valid: true},
		AccountType:  accountHuman,
	}
	token, err := a.startSession(r.Context(), p, a.sessionToken(r), func(tx *sql.Tx) error {
		if insertErr := insertPlayer(r.Context(), tx, *p); insertErr != nil || email == "" {
			return insertErr
		}

		return insertUnconfirmedEmail(r.Context(), tx, p.UserID, email)
	})
	if err != nil {
		a.site.Fail(w, r, err)
		return
	}

	if email != "" {
		a.queueRegistrationLink(r, linkRequest{
			UserID: p.UserID, Username: username, Address: email, Locale: web.RequestLocale(r),
		})
	}

	a.answerSignedIn(w, token, body["next"])
}

func (a *Accounts) guestLogin(w http.ResponseWriter, r *http.Request, p *Principal) {
	body, _, ok := a.readCredentials(w, r)
	if !ok {
		return
	}

	if p != nil {
		web.NoStoreJSON(w, http.StatusOK, nextAnswer{Next: nextPath(body["next"])})
		return
	}

	if !a.guests.consume(clientIP(r)) {
		web.NoStoreJSON(w, http.StatusTooManyRequests, web.ErrorAnswer{Error: "guest_rate_limited"})
		return
	}

	token, err := a.startGuestSession(r.Context(), a.sessionToken(r))
	if err != nil {
		a.site.Fail(w, r, err)
		return
	}

	a.answerSignedIn(w, token, body["next"])
}

func (a *Accounts) logout(w http.ResponseWriter, r *http.Request) {
	raw, ok := web.ReadBody(w, r)
	if !ok {
		return
	}

	form, err := url.ParseQuery(string(raw))
	if err != nil || !web.ValidCSRF(r, form.Get(web.CSRFFormField)) {
		a.site.SessionExpired(w, r)
		return
	}

	if token := a.sessionToken(r); token != "" {
		if err = a.endSession(r.Context(), token); err != nil {
			a.site.Fail(w, r, err)
			return
		}
	}

	http.SetCookie(w, &http.Cookie{Name: a.cfg.SessionCookie, Path: "/", MaxAge: -1})
	http.Redirect(w, r, "/login", http.StatusSeeOther)
}

type sessionUser struct {
	Username           string `json:"username"`
	IsGuest            bool   `json:"is_guest"`
	Character          *int64 `json:"character"`
	HasNewAchievements bool   `json:"has_new_achievements,omitempty"`
}

type accountLimits struct {
	UsernameMinLength int `json:"username_min_length"`
	UsernameMaxLength int `json:"username_max_length"`
	PasswordMinLength int `json:"password_min_length"`
	PasswordMaxLength int `json:"password_max_length"`
}

type sessionDescription struct {
	User   *sessionUser  `json:"user"`
	Limits accountLimits `json:"limits"`
}

func (a *Accounts) describe(r *http.Request, p *Principal) (sessionDescription, error) {
	described := sessionDescription{Limits: accountLimits{
		UsernameMinLength: usernameMinLength,
		UsernameMaxLength: usernameMaxLength,
		PasswordMinLength: passwordMinLength,
		PasswordMaxLength: passwordMaxLength,
	}}
	if p == nil {
		return described, nil
	}

	user := &sessionUser{Username: p.Username, IsGuest: p.IsGuest}
	if !p.IsGuest {
		read := a.accountStateAfterVisit
		if p.ByAPIKey {
			read = a.accountState
		}

		state, err := read(r.Context(), p.UserID)
		if err != nil {
			return described, err
		}

		user.Character = state.Character
		user.HasNewAchievements = state.hasNewAchievements()
	}

	described.User = user
	return described, nil
}

func (a *Accounts) session(w http.ResponseWriter, r *http.Request, p *Principal) {
	described, err := a.describe(r, p)
	if err != nil {
		a.site.Fail(w, r, err)
		return
	}

	web.NoStoreJSON(w, http.StatusOK, described)
}

func (a *Accounts) shell(w http.ResponseWriter, r *http.Request, p *Principal) {
	described, err := a.describe(r, p)
	if err != nil {
		a.site.Fail(w, r, err)
		return
	}

	seed, err := json.Marshal(described)
	if err != nil {
		a.site.Fail(w, r, err)
		return
	}

	a.site.RenderShell(w, r, string(seed))
}

type apiTokenState struct {
	HasAccount bool   `json:"has_account"`
	HasToken   bool   `json:"has_token"`
	Header     string `json:"header"`
}

func (a *Accounts) apiTokenState(w http.ResponseWriter, r *http.Request, p *Principal) {
	account, err := a.accountOf(r.Context(), p)
	if err != nil {
		a.site.Fail(w, r, err)
		return
	}

	web.NoStoreJSON(w, http.StatusOK, apiTokenState{
		HasAccount: account != nil,
		HasToken:   account != nil && account.APIKeyHash.Valid,
		Header:     apiKeyHeader,
	})
}

func (a *Accounts) accountForSetting(w http.ResponseWriter, r *http.Request, p *Principal) (jsonBody, *Player, bool) {
	body, ok := readJSONObject(w, r)
	if !ok {
		return nil, nil, false
	}

	if !web.ValidCSRF(r, "") {
		a.site.RejectCSRF(w, r)
		return nil, nil, false
	}

	account, err := a.accountOf(r.Context(), p)
	if err != nil {
		a.site.Fail(w, r, err)
		return nil, nil, false
	}

	if account == nil {
		web.NoStoreJSON(w, http.StatusForbidden, web.ErrorAnswer{Error: "guest_account"})
		return nil, nil, false
	}

	return body, account, true
}

type tokenAnswer struct {
	Token string `json:"token"`
}

func (a *Accounts) issueAPIToken(w http.ResponseWriter, r *http.Request, p *Principal) {
	_, account, ok := a.accountForSetting(w, r, p)
	if !ok {
		return
	}

	token, tokenHash := newToken()
	err := db.Write(r.Context(), a.db, func(tx *sql.Tx) error {
		if err := requireLiveCredential(r.Context(), tx, p); err != nil {
			return err
		}

		return updateAPIKeyHash(r.Context(), tx, account.UserID, tokenHash)
	})
	if errors.Is(err, errCredentialRevoked) {
		unauthenticatedJSON(w, r)
		return
	}

	if err != nil {
		a.site.Fail(w, r, err)
		return
	}

	if account.APIKeyHash.Valid {
		a.revoke(account.APIKeyHash.String)
	}

	web.NoStoreJSON(w, http.StatusCreated, tokenAnswer{Token: token})
}

type characterAnswer struct {
	Character int `json:"character"`
}

func (a *Accounts) setCharacter(w http.ResponseWriter, r *http.Request, p *Principal) {
	body, account, ok := a.accountForSetting(w, r, p)
	if !ok {
		return
	}

	number, _ := body["character"].(json.Number)
	chosen, err := strconv.Atoi(string(number))
	if err != nil || !character.IsKnown(chosen) {
		web.NoStoreJSON(w, http.StatusBadRequest, web.ErrorAnswer{Error: "unknown_character"})
		return
	}

	if err = setCharacter(r.Context(), a.db, account.UserID, chosen); err != nil {
		a.site.Fail(w, r, err)
		return
	}

	web.NoStoreJSON(w, http.StatusOK, characterAnswer{Character: chosen})
}
