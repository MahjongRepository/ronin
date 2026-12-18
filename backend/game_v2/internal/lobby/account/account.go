package account

import (
	"database/sql"
	"log/slog"
	"net/http"
	"time"

	"github.com/MahjongRepository/ronin/backend/game_v2/internal/lobby/web"
)

type Config struct {
	BcryptCost      int
	CookieSecure    bool
	DevMode         bool
	WSAllowedOrigin string
	Now             func() time.Time
}

type Accounts struct {
	db      *sql.DB
	site    *web.Site
	logger  *slog.Logger
	cfg     Config
	sockets *Sockets
	guests  *keyedRateLimiter
}

func New(conn *sql.DB, site *web.Site, sockets *Sockets, cfg Config, logger *slog.Logger) *Accounts {
	if cfg.Now == nil {
		cfg.Now = time.Now
	}

	return &Accounts{
		db:      conn,
		site:    site,
		logger:  logger,
		cfg:     cfg,
		sockets: sockets,
		guests:  newKeyedRateLimiter(guestLoginRefillEvery, guestLoginBurst),
	}
}

func (a *Accounts) Register(router *Router) {
	for _, page := range [...]string{
		"/{$}", "/games", "/stats", "/stats/players", "/stats/players/{username}", "/rooms/{room_id}", "/settings",
		"/tournaments", "/tournaments/{tournament_id}",
	} {
		router.ProtectedHTML("GET "+page, a.shell)
	}

	router.AdminHTML("GET /admin/monitoring", a.shell)
	router.Public("GET /login", http.HandlerFunc(a.publicShell))
	router.Public("GET /register", http.HandlerFunc(a.publicShell))
	if a.cfg.DevMode {
		router.Public("GET /storybook", http.HandlerFunc(a.publicShell))
	}

	router.Public("POST /logout", http.HandlerFunc(a.logout))
	router.Public("POST /api/lobby/auth/login", http.HandlerFunc(a.login))
	router.Public("POST /api/lobby/auth/register", http.HandlerFunc(a.register))
	router.Public("POST /api/lobby/auth/guest", http.HandlerFunc(a.guestLogin))
	router.Public("GET /api/lobby/session", http.HandlerFunc(a.session))
	router.ProtectedJSON("GET /api/lobby/api-token", a.apiTokenState)
	router.ProtectedJSON("POST /api/lobby/api-token", a.issueAPIToken)
	router.ProtectedJSON("POST /api/lobby/character", a.setCharacter)
}

func (a *Accounts) now() float64 {
	return unixSeconds(a.cfg.Now())
}

func unixSeconds(t time.Time) float64 {
	return float64(t.UnixNano()) / float64(time.Second)
}

func (a *Accounts) fail(w http.ResponseWriter, r *http.Request, err error) {
	a.logger.Error("request failed", "method", r.Method, "path", r.URL.Path, "error", err)
	a.site.Error(w, r, http.StatusInternalServerError)
}
