package account

import (
	"bytes"
	"database/sql"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"unicode"
	"uuid"

	"github.com/MahjongRepository/ronin/backend/game_v2/internal/lobby/web"
	"github.com/MahjongRepository/ronin/backend/game_v2/internal/wire"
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
		noStoreJSON(w, http.StatusBadRequest, errorAnswer{Error: "invalid_body"})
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

func (a *Accounts) readCredentials(w http.ResponseWriter, r *http.Request, fields ...string) (jsonBody, []string, bool) {
	body, ok := readJSONObject(w, r)
	if !ok {
		return nil, nil, false
	}

	values, ok := body.strings(fields...)
	if !ok {
		noStoreJSON(w, http.StatusBadRequest, errorAnswer{Error: "invalid_body"})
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

func answerAuthError(w http.ResponseWriter, err *authError) {
	noStoreJSON(w, http.StatusBadRequest, authErrorAnswer{
		Error:  "auth_error",
		Code:   err.Code,
		Params: err.Params,
		Field:  err.field(),
	})
}

type nextAnswer struct {
	Next string `json:"next"`
}

func (a *Accounts) answerSignedIn(w http.ResponseWriter, token string, next any) {
	http.SetCookie(w, &http.Cookie{
		Name:     sessionCookieName,
		Value:    token,
		Path:     "/",
		MaxAge:   sessionMaxAgeSeconds,
		HttpOnly: true,
		Secure:   a.cfg.CookieSecure,
		SameSite: http.SameSiteLaxMode,
	})
	noStoreJSON(w, http.StatusOK, nextAnswer{Next: nextPath(next)})
}

func (a *Accounts) login(w http.ResponseWriter, r *http.Request) {
	body, credentials, ok := a.readCredentials(w, r, "username", "password")
	if !ok {
		return
	}

	p, err := playerByUsername(r.Context(), a.db, credentials[0])
	if err != nil {
		a.fail(w, r, err)
		return
	}

	if p == nil || p.AccountType == accountBot || !passwordMatches(p, credentials[1]) {
		answerAuthError(w, newAuthError(codeWrongCredentials, nil))
		return
	}

	token, err := a.startSession(r.Context(), p, sessionToken(r), nil)
	if err != nil {
		a.fail(w, r, err)
		return
	}

	a.answerSignedIn(w, token, body["next"])
}

type mismatchAnswer struct {
	Error string `json:"error"`
	Field string `json:"field"`
}

func (a *Accounts) register(w http.ResponseWriter, r *http.Request) {
	body, credentials, ok := a.readCredentials(w, r, "username", "password", "confirm_password")
	if !ok {
		return
	}

	username, password := credentials[0], credentials[1]
	if password != credentials[2] {
		noStoreJSON(w, http.StatusBadRequest, mismatchAnswer{Error: "passwords_mismatch", Field: "confirm_password"})
		return
	}

	if invalid := validateUsername(username); invalid != nil {
		answerAuthError(w, invalid)
		return
	}

	if invalid := validatePassword(password); invalid != nil {
		answerAuthError(w, invalid)
		return
	}

	existing, err := playerByUsername(r.Context(), a.db, username)
	if err != nil {
		a.fail(w, r, err)
		return
	}

	if existing != nil {
		answerAuthError(w, newAuthError(codeUsernameTaken, map[string]any{"username": username}))
		return
	}

	passwordHash, err := hashPassword(password, a.cfg.BcryptCost)
	if err != nil {
		a.fail(w, r, err)
		return
	}

	p := &Player{
		UserID:       uuid.NewV4().String(),
		Username:     username,
		PasswordHash: sql.NullString{String: passwordHash, Valid: true},
		AccountType:  accountHuman,
	}
	token, err := a.startSession(r.Context(), p, sessionToken(r), p)
	if err != nil {
		a.fail(w, r, err)
		return
	}

	a.answerSignedIn(w, token, body["next"])
}

func (a *Accounts) guestLogin(w http.ResponseWriter, r *http.Request) {
	body, _, ok := a.readCredentials(w, r)
	if !ok {
		return
	}

	p, err := a.authenticate(r.Context(), r)
	if err != nil {
		a.fail(w, r, err)
		return
	}

	if p != nil {
		noStoreJSON(w, http.StatusOK, nextAnswer{Next: nextPath(body["next"])})
		return
	}

	if !a.guests.consume(clientIP(r)) {
		noStoreJSON(w, http.StatusTooManyRequests, errorAnswer{Error: "guest_rate_limited"})
		return
	}

	token, err := a.startGuestSession(r.Context(), sessionToken(r))
	if err != nil {
		a.fail(w, r, err)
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

	if token := sessionToken(r); token != "" {
		if err = a.endSession(r.Context(), token); err != nil {
			a.fail(w, r, err)
			return
		}
	}

	http.SetCookie(w, &http.Cookie{Name: sessionCookieName, Path: "/", MaxAge: -1})
	http.Redirect(w, r, "/login", http.StatusSeeOther)
}

type sessionUser struct {
	Username  string `json:"username"`
	IsGuest   bool   `json:"is_guest"`
	Character *int64 `json:"character"`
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

	account, err := a.accountOf(r.Context(), p)
	if err != nil {
		return described, err
	}

	described.User = &sessionUser{Username: p.Username, IsGuest: p.IsGuest}
	if account != nil && account.Character.Valid {
		described.User.Character = &account.Character.Int64
	}

	return described, nil
}

func (a *Accounts) session(w http.ResponseWriter, r *http.Request) {
	p, err := a.authenticate(r.Context(), r)
	if err != nil {
		a.fail(w, r, err)
		return
	}

	described, err := a.describe(r, p)
	if err != nil {
		a.fail(w, r, err)
		return
	}

	noStoreJSON(w, http.StatusOK, described)
}

func (a *Accounts) shell(w http.ResponseWriter, r *http.Request, p *Principal) {
	described, err := a.describe(r, p)
	if err != nil {
		a.fail(w, r, err)
		return
	}

	seed, err := json.Marshal(described)
	if err != nil {
		a.fail(w, r, err)
		return
	}

	a.site.RenderShell(w, r, string(seed))
}

func (a *Accounts) publicShell(w http.ResponseWriter, r *http.Request) {
	p, err := a.authenticate(r.Context(), r)
	if err != nil {
		a.fail(w, r, err)
		return
	}

	a.shell(w, r, p)
}

type apiTokenState struct {
	HasAccount bool   `json:"has_account"`
	HasToken   bool   `json:"has_token"`
	Header     string `json:"header"`
}

func (a *Accounts) apiTokenState(w http.ResponseWriter, r *http.Request, p *Principal) {
	account, err := a.accountOf(r.Context(), p)
	if err != nil {
		a.fail(w, r, err)
		return
	}

	noStoreJSON(w, http.StatusOK, apiTokenState{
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
		a.fail(w, r, err)
		return nil, nil, false
	}

	if account == nil {
		noStoreJSON(w, http.StatusForbidden, errorAnswer{Error: "guest_account"})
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
	if err := setAPIKeyHash(r.Context(), a.db, account.UserID, tokenHash); err != nil {
		a.fail(w, r, err)
		return
	}

	if account.APIKeyHash.Valid {
		a.revoke(account.APIKeyHash.String)
	}

	noStoreJSON(w, http.StatusCreated, tokenAnswer{Token: token})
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
	character, err := strconv.Atoi(string(number))
	if err != nil || !wire.IsKnownCharacter(character) {
		noStoreJSON(w, http.StatusBadRequest, errorAnswer{Error: "unknown_character"})
		return
	}

	if err = setCharacter(r.Context(), a.db, account.UserID, character); err != nil {
		a.fail(w, r, err)
		return
	}

	noStoreJSON(w, http.StatusOK, characterAnswer{Character: character})
}
