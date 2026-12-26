package account

import (
	"context"
	"database/sql"
	"fmt"
	"net/http"
	"time"

	"github.com/MahjongRepository/ronin/backend/lobby/internal/web"
)

type Config struct {
	BcryptCost      int
	CookieSecure    bool
	SessionCookie   string
	DevMode         bool
	WSAllowedOrigin string
	Now             func() time.Time
}

type Accounts struct {
	db      *sql.DB
	site    *web.Site
	cfg     Config
	sockets *Sockets
	guests  *keyedRateLimiter

	readSession   *sql.Stmt
	readCharacter *sql.Stmt
}

func New(ctx context.Context, conn *sql.DB, site *web.Site, sockets *Sockets, cfg Config) (*Accounts, error) {
	if cfg.Now == nil {
		cfg.Now = time.Now
	}

	readSession, err := conn.PrepareContext(ctx, selectLiveSessionSQL)
	if err != nil {
		return nil, fmt.Errorf("prepare the session read: %w", err)
	}

	readCharacter, err := conn.PrepareContext(ctx, selectCharacterSQL)
	if err != nil {
		return nil, fmt.Errorf("prepare the character read: %w", err)
	}

	return &Accounts{
		db:      conn,
		site:    site,
		cfg:     cfg,
		sockets: sockets,
		guests:  newKeyedRateLimiter(guestLoginsPerSecond, guestLoginBurst),

		readSession:   readSession,
		readCharacter: readCharacter,
	}, nil
}

func (a *Accounts) Register(router *Router) {
	for _, page := range [...]string{
		"/{$}", "/games", "/stats", "/stats/players", "/stats/players/{username}", "/stats/yakuman",
		"/rooms/{room_id}", "/settings", "/tournaments", "/tournaments/{tournament_id}",
	} {
		router.ProtectedHTML("GET "+page, a.shell)
	}

	router.AdminHTML("GET /admin/monitoring", a.shell)
	router.PublicMaybeSignedIn("GET /tools/analysis", a.shell)
	router.PublicMaybeSignedIn("GET /login", a.shell)
	router.PublicMaybeSignedIn("GET /register", a.shell)
	if a.cfg.DevMode {
		router.PublicMaybeSignedIn("GET /storybook", a.shell)
	}

	router.Public("POST /logout", http.HandlerFunc(a.logout))
	router.Public("POST /api/lobby/auth/login", http.HandlerFunc(a.login))
	router.Public("POST /api/lobby/auth/register", http.HandlerFunc(a.register))
	router.PublicMaybeSignedIn("POST /api/lobby/auth/guest", a.guestLogin)
	router.PublicMaybeSignedIn("GET /api/lobby/session", a.session)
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
