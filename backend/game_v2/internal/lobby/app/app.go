package app

import (
	"context"
	"database/sql"
	"encoding/json"
	"log/slog"
	"net/http"
	"sync"
	"time"

	"github.com/MahjongRepository/ronin/backend/game_v2/internal/lobby/db"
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
}

const devVersion = "dev"

func (c Config) DevMode() bool {
	return c.Version == devVersion
}

type App struct {
	cfg    Config
	logger *slog.Logger
	db     *sql.DB
	mux    *http.ServeMux

	loops     []func(context.Context)
	running   sync.WaitGroup
	stopLoops context.CancelFunc
}

func New(ctx context.Context, cfg Config, logger *slog.Logger) (*App, error) {
	conn, err := db.Open(ctx, cfg.DatabasePath, logger)
	if err != nil {
		return nil, err
	}

	a := &App{cfg: cfg, logger: logger, db: conn, mux: http.NewServeMux()}
	a.mux.HandleFunc("GET /health", a.health)

	return a, nil
}

func (a *App) Handler() http.Handler {
	return a.mux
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

func (a *App) health(w http.ResponseWriter, _ *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	err := json.NewEncoder(w).Encode(healthBody{Status: "ok", Version: a.cfg.Version, Commit: a.cfg.Commit})
	if err != nil {
		a.logger.Error("write health", "error", err)
	}
}
