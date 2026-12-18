package account

import (
	"net/http"
	"net/url"

	"github.com/MahjongRepository/ronin/backend/game_v2/internal/lobby/web"
)

type AuthenticatedHandler func(w http.ResponseWriter, r *http.Request, p *Principal)

// Router registers every route under one auth policy; the mux it wraps is never handed out, so no
// route exists without a policy.
type Router struct {
	mux      *http.ServeMux
	accounts *Accounts
}

func NewRouter(mux *http.ServeMux, accounts *Accounts) *Router {
	return &Router{mux: mux, accounts: accounts}
}

func (rt *Router) Public(pattern string, handler http.Handler) {
	rt.mux.Handle(pattern, handler)
}

func (rt *Router) PublicMaybeSignedIn(pattern string, handler AuthenticatedHandler) {
	rt.mux.HandleFunc(pattern, func(w http.ResponseWriter, r *http.Request) {
		p, err := rt.accounts.authenticate(r.Context(), r)
		if err != nil {
			rt.accounts.fail(w, r, err)
			return
		}

		handler(w, r, p)
	})
}

func (rt *Router) ProtectedHTML(pattern string, handler AuthenticatedHandler) {
	rt.authenticated(pattern, handler, loginRedirect)
}

func (rt *Router) ProtectedJSON(pattern string, handler AuthenticatedHandler) {
	rt.authenticated(pattern, handler, unauthenticatedJSON)
}

func (rt *Router) APIKeyJSON(pattern string, handler AuthenticatedHandler) {
	rt.authenticated(pattern, func(w http.ResponseWriter, r *http.Request, p *Principal) {
		if !p.ByAPIKey {
			apiKeyRequired(w, r)
			return
		}

		handler(w, r, p)
	}, apiKeyRequired)
}

func (rt *Router) AdminHTML(pattern string, handler AuthenticatedHandler) {
	rt.authenticated(pattern, rt.adminOnly(handler, func(w http.ResponseWriter, r *http.Request) {
		rt.accounts.site.Error(w, r, http.StatusNotFound)
	}), loginRedirect)
}

func (rt *Router) AdminJSON(pattern string, handler AuthenticatedHandler) {
	rt.authenticated(pattern, rt.adminOnly(handler, func(w http.ResponseWriter, _ *http.Request) {
		noStoreJSON(w, http.StatusNotFound, errorAnswer{Error: "not_found"})
	}), unauthenticatedJSON)
}

func (rt *Router) authenticated(pattern string, handler AuthenticatedHandler, refuse http.HandlerFunc) {
	rt.mux.HandleFunc(pattern, func(w http.ResponseWriter, r *http.Request) {
		p, err := rt.accounts.authenticate(r.Context(), r)
		if err != nil {
			rt.accounts.fail(w, r, err)
			return
		}

		if p == nil {
			refuse(w, r)
			return
		}

		handler(w, r, p)
	})
}

func (rt *Router) adminOnly(handler AuthenticatedHandler, refuse http.HandlerFunc) AuthenticatedHandler {
	return func(w http.ResponseWriter, r *http.Request, p *Principal) {
		account, err := rt.accounts.accountOf(r.Context(), p)
		if err != nil {
			rt.accounts.fail(w, r, err)
			return
		}

		if account == nil || !account.IsAdmin {
			refuse(w, r)
			return
		}

		handler(w, r, p)
	}
}

func loginRedirect(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		http.Redirect(w, r, "/login", http.StatusSeeOther)
		return
	}

	next := r.URL.EscapedPath()
	if r.URL.RawQuery != "" {
		next += "?" + r.URL.RawQuery
	}

	http.Redirect(w, r, "/login?"+url.Values{"next": {next}}.Encode(), http.StatusSeeOther)
}

type errorAnswer struct {
	Error string `json:"error"`
}

func unauthenticatedJSON(w http.ResponseWriter, _ *http.Request) {
	web.JSON(w, http.StatusUnauthorized, errorAnswer{Error: "Authentication required"})
}

func apiKeyRequired(w http.ResponseWriter, _ *http.Request) {
	web.JSON(w, http.StatusUnauthorized, errorAnswer{Error: "API key required"})
}

func noStoreJSON(w http.ResponseWriter, status int, body any) {
	w.Header().Set("Cache-Control", web.NoStore)
	web.JSON(w, status, body)
}

// Socket registers a WebSocket route: an unauthenticated handshake, and a cookie-authenticated one whose
// Origin is not the allowed one, are refused with 403 before any upgrade; a key skips the Origin check.
func (rt *Router) Socket(pattern string, handler AuthenticatedHandler) {
	rt.mux.HandleFunc(pattern, func(w http.ResponseWriter, r *http.Request) {
		p, err := rt.accounts.authenticate(r.Context(), r)
		if err != nil {
			rt.accounts.fail(w, r, err)
			return
		}

		if p == nil || (!p.ByAPIKey && r.Header.Get("Origin") != rt.accounts.cfg.WSAllowedOrigin) {
			rt.accounts.site.Error(w, r, http.StatusForbidden)
			return
		}

		handler(w, r, p)
	})
}
