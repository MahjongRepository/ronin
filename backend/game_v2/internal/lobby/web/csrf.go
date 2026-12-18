package web

import (
	"crypto/rand"
	"crypto/subtle"
	"net/http"
	"net/url"
)

const (
	csrfCookieName = "csrf_token"
	csrfHeaderName = "X-CSRF-Token"
	CSRFFormField  = "csrf_token"
)

func (s *Site) csrfToken(w http.ResponseWriter, r *http.Request) string {
	cookie, err := r.Cookie(csrfCookieName)
	if err == nil && cookie.Value != "" {
		return cookie.Value
	}

	token := rand.Text()
	if !isCrossSitePost(r) {
		http.SetCookie(w, &http.Cookie{
			Name:     csrfCookieName,
			Value:    token,
			Path:     "/",
			HttpOnly: true,
			Secure:   s.cfg.CookieSecure,
			SameSite: http.SameSiteLaxMode,
		})
	}

	return token
}

func isCrossSitePost(r *http.Request) bool {
	if r.Method == http.MethodGet || r.Method == http.MethodHead {
		return false
	}

	if fetchSite := r.Header.Values("Sec-Fetch-Site"); len(fetchSite) > 0 {
		return fetchSite[0] == "cross-site"
	}

	origin := r.Header.Get("Origin")
	if origin == "" {
		return false
	}

	parsed, err := url.Parse(origin)
	if err != nil {
		return true
	}

	return parsed.Scheme != RequestScheme(r) || parsed.Host != r.Host
}

func RequestScheme(r *http.Request) string {
	switch proto := r.Header.Get("X-Forwarded-Proto"); proto {
	case "http", "https":
		return proto
	}

	if r.TLS != nil {
		return "https"
	}

	return "http"
}

func LobbyWebSocketURL(r *http.Request, path string) string {
	scheme := "ws"
	if RequestScheme(r) == "https" {
		scheme = "wss"
	}

	return scheme + "://" + r.Host + path
}

func ValidCSRF(r *http.Request, formToken string) bool {
	cookie, err := r.Cookie(csrfCookieName)
	if err != nil || cookie.Value == "" {
		return false
	}

	sent := formToken
	if values := r.Header.Values(csrfHeaderName); len(values) > 0 {
		sent = values[0]
	}

	return sent != "" && subtle.ConstantTimeCompare([]byte(cookie.Value), []byte(sent)) == 1
}

type csrfRejection struct {
	Error     string `json:"error"`
	CSRFToken string `json:"csrf_token"`
}

func (s *Site) RejectCSRF(w http.ResponseWriter, r *http.Request) {
	token := s.csrfToken(w, r)
	w.Header().Set("Cache-Control", NoStore)
	JSON(w, http.StatusForbidden, csrfRejection{Error: "csrf_invalid", CSRFToken: token})
}

const NoStore = "no-store"
