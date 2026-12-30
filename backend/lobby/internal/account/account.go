package account

import (
	"context"
	"database/sql"
	"fmt"
	"log/slog"
	"net/http"
	"time"

	"github.com/MahjongRepository/ronin/backend/internal/database"
	"github.com/MahjongRepository/ronin/backend/lobby/internal/mail"
	"github.com/MahjongRepository/ronin/backend/lobby/internal/web"
)

type Config struct {
	BcryptCost      int
	CookieSecure    bool
	SessionCookie   string
	DevMode         bool
	WSAllowedOrigin string
	PublicOrigin    string
	SendMail        func(ctx context.Context, m mail.Message) error
	Now             func() time.Time
}

type Accounts struct {
	db      *database.DB
	site    *web.Site
	cfg     Config
	sockets *Sockets
	guests  *web.KeyedRateLimiter
	logger  *slog.Logger

	emailsByClient      *web.KeyedRateLimiter
	emailsByAddress     *web.KeyedRateLimiter
	recoveriesByAddress *web.KeyedRateLimiter
	passwordTries       *web.KeyedRateLimiter
	queuedEmails        chan queuedEmail

	readSession      *sql.Stmt
	readAccountState *sql.Stmt
}

func New(ctx context.Context, conn *database.DB, site *web.Site, sockets *Sockets, cfg Config, logger *slog.Logger) (*Accounts, error) {
	if cfg.Now == nil {
		cfg.Now = time.Now
	}

	readSession, err := conn.PrepareRead(ctx, selectLiveSessionSQL)
	if err != nil {
		return nil, fmt.Errorf("prepare the session read: %w", err)
	}

	readAccountState, err := conn.PrepareRead(ctx, selectAccountStateSQL)
	if err != nil {
		return nil, fmt.Errorf("prepare the account state read: %w", err)
	}

	return &Accounts{
		db:      conn,
		site:    site,
		cfg:     cfg,
		sockets: sockets,
		guests:  web.NewKeyedRateLimiter(guestLoginsPerSecond, guestLoginBurst),
		logger:  logger,

		emailsByClient:      web.NewKeyedRateLimiter(emailsPerClientPerSecond, emailsPerClientBurst),
		emailsByAddress:     web.NewKeyedRateLimiter(emailsPerAddressPerSecond, emailsPerAddressBurst),
		recoveriesByAddress: web.NewKeyedRateLimiter(emailsPerAddressPerSecond, emailsPerAddressBurst),
		passwordTries:       web.NewKeyedRateLimiter(passwordTriesPerSecond, passwordTriesBurst),
		queuedEmails:        make(chan queuedEmail, emailsQueued),

		readSession:      readSession,
		readAccountState: readAccountState,
	}, nil
}

func (a *Accounts) Register(router *Router) {
	for _, page := range [...]string{
		"/{$}", "/games", "/stats", "/stats/players", "/stats/players/{username}",
		"/stats/players/{username}/achievements", "/stats/yakuman",
		"/rooms/{room_id}", "/settings", "/tournaments", "/tournaments/{tournament_id}", "/achievements",
		"/ranked/{game_type}",
	} {
		router.ProtectedHTML("GET "+page, a.shell)
	}

	router.AdminHTML("GET /admin/monitoring", a.shell)
	router.PublicMaybeSignedIn("GET /tools/analysis", a.shell)
	router.PublicMaybeSignedIn("GET /learn", a.shell)
	router.PublicMaybeSignedIn("GET /learn/{course}", a.shell)
	router.PublicMaybeSignedIn("GET /learn/{course}/{lesson}", a.shell)
	router.PublicMaybeSignedIn("GET /login", a.shell)
	router.PublicMaybeSignedIn("GET /register", a.shell)
	router.PublicMaybeSignedIn("GET /forgot-password", a.shell)
	router.PublicMaybeSignedIn("GET /reset-password", a.shell)
	router.PublicMaybeSignedIn("GET /confirm-email", a.shell)
	if a.cfg.DevMode {
		router.PublicMaybeSignedIn("GET /storybook", a.shell)
	}

	router.Public("POST /logout", http.HandlerFunc(a.logout))
	router.Public("POST /api/lobby/auth/login", http.HandlerFunc(a.login))
	router.Public("POST /api/lobby/auth/register", http.HandlerFunc(a.register))
	router.Public("POST /api/lobby/auth/forgot-password", http.HandlerFunc(a.forgotPassword))
	router.Public("POST /api/lobby/auth/reset-password", http.HandlerFunc(a.resetPassword))
	router.PublicMaybeSignedIn("POST /api/lobby/auth/guest", a.guestLogin)
	router.PublicMaybeSignedIn("GET /api/lobby/session", a.session)
	router.ProtectedJSON("GET /api/lobby/api-token", a.apiTokenState)
	router.ProtectedJSON("POST /api/lobby/api-token", a.issueAPIToken)
	router.ProtectedJSON("POST /api/lobby/character", a.setCharacter)
	router.ProtectedJSON("GET /api/lobby/email", a.email)
	router.ProtectedJSON("POST /api/lobby/email", a.setEmail)
	router.Public("POST /api/lobby/email/confirm", http.HandlerFunc(a.confirmEmail))
	router.ProtectedJSON("POST /api/lobby/email/remove", a.removeEmail)
	router.ProtectedJSON("GET /api/lobby/achievements", a.achievements)
	router.ProtectedJSON("GET /api/lobby/stats/players/{username}/achievements", a.playerAchievements)
	router.ProtectedJSON("POST /api/lobby/achievements/seen", a.achievementsSeen)
	router.ProtectedJSON("POST /api/lobby/learn/progress", a.learnProgress)
}

func (a *Accounts) now() float64 {
	return unixSeconds(a.cfg.Now())
}

func unixSeconds(t time.Time) float64 {
	return float64(t.UnixNano()) / float64(time.Second)
}
