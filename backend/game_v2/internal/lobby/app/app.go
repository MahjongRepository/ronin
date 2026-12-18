package app

import (
	"context"
	"database/sql"
	"errors"
	"log/slog"
	"net/http"
	"sync"
	"time"

	"github.com/MahjongRepository/ronin/backend/game_v2/internal/lobby/account"
	"github.com/MahjongRepository/ronin/backend/game_v2/internal/lobby/db"
	"github.com/MahjongRepository/ronin/backend/game_v2/internal/lobby/games"
	"github.com/MahjongRepository/ronin/backend/game_v2/internal/lobby/gameserver"
	"github.com/MahjongRepository/ronin/backend/game_v2/internal/lobby/web"
)

type Config struct {
	AllowedHosts       []string
	GameServerURL      string
	GameServerWSURL    string
	ReplayDir          string
	MetricsDBPath      string
	WSAllowedOrigin    string
	InternalAPISecret  string
	DatabasePath       string
	LogDir             string
	CORSOrigins        []string
	StaticDir          string
	AssetsDir          string
	ViteDevURL         string
	GameClientURL      string
	GameClientV2Dir    string
	GameClientV2DevURL string

	TournamentGamePollInterval time.Duration
	PlayingGamesPollInterval   time.Duration

	CookieSecure bool
	BcryptRounds int
	LogLevel     slog.Level
	LogJSON      bool
	Version      string
	Commit       string

	Now func() time.Time
}

const devVersion = "dev"

func (c Config) DevMode() bool {
	return c.Version == devVersion
}

type App struct {
	cfg    Config
	logger *slog.Logger
	db     *sql.DB
	site   *web.Site
	mux    *http.ServeMux
	router *account.Router

	loops     []func(context.Context)
	running   sync.WaitGroup
	stopLoops context.CancelFunc
}

func New(ctx context.Context, cfg Config, logger *slog.Logger) (*App, error) {
	site, err := web.New(web.Config{
		AllowedHosts:       cfg.AllowedHosts,
		CORSOrigins:        cfg.CORSOrigins,
		StaticDir:          cfg.StaticDir,
		AssetsDir:          cfg.AssetsDir,
		ViteDevURL:         cfg.ViteDevURL,
		GameClientV2Dir:    cfg.GameClientV2Dir,
		GameClientV2DevURL: cfg.GameClientV2DevURL,
		Version:            cfg.Version,
		Commit:             cfg.Commit,
		DevMode:            cfg.DevMode(),
		CookieSecure:       cfg.CookieSecure,
	}, logger)
	if err != nil {
		return nil, err
	}

	conn, err := db.Open(ctx, cfg.DatabasePath, logger)
	if err != nil {
		return nil, err
	}

	accounts := account.New(conn, site, account.NewSockets(), account.Config{
		BcryptCost:   cfg.BcryptRounds,
		CookieSecure: cfg.CookieSecure,
		DevMode:      cfg.DevMode(),
		Now:          cfg.Now,
	}, logger)
	mux := http.NewServeMux()
	router := account.NewRouter(mux, accounts)
	router.Public("GET /health", health(cfg))
	accounts.Register(router)
	gameServer := gameserver.New(cfg.GameServerURL, cfg.InternalAPISecret, logger)
	games.New(conn, site, gameServer, games.Config{
		ReplayDir:       cfg.ReplayDir,
		GameServerWSURL: cfg.GameServerWSURL,
		GameClientURL:   cfg.GameClientURL,
	}, logger).Register(router)
	err = site.Register(router.Public)
	if err != nil {
		return nil, errors.Join(err, conn.Close())
	}

	return &App{cfg: cfg, logger: logger, db: conn, site: site, mux: mux, router: router}, nil
}

func (a *App) Router() *account.Router {
	return a.router
}

func (a *App) Handler() http.Handler {
	return a.site.Handler(a.mux)
}

func (a *App) Run(ctx context.Context) {
	loopCtx, stop := context.WithCancel(ctx)
	a.stopLoops = stop
	for _, loop := range a.loops {
		a.running.Go(func() { loop(loopCtx) })
	}
}

func (a *App) Shutdown(_ context.Context) error {
	if a.stopLoops != nil {
		a.stopLoops()
	}

	a.running.Wait()
	return a.db.Close()
}

type healthBody struct {
	Status  string `json:"status"`
	Version string `json:"version"`
	Commit  string `json:"commit"`
}

func health(cfg Config) http.HandlerFunc {
	body := healthBody{Status: "ok", Version: cfg.Version, Commit: cfg.Commit}
	return func(w http.ResponseWriter, _ *http.Request) {
		web.JSON(w, http.StatusOK, body)
	}
}
