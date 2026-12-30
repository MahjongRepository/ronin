package app

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"slices"
	"sync"
	"time"

	"github.com/MahjongRepository/ronin/backend/internal/database"
	"github.com/MahjongRepository/ronin/backend/lobby/internal/account"
	"github.com/MahjongRepository/ronin/backend/lobby/internal/db"
	"github.com/MahjongRepository/ronin/backend/lobby/internal/games"
	"github.com/MahjongRepository/ronin/backend/lobby/internal/gameserver"
	"github.com/MahjongRepository/ronin/backend/lobby/internal/mail"
	"github.com/MahjongRepository/ronin/backend/lobby/internal/monitoring"
	"github.com/MahjongRepository/ronin/backend/lobby/internal/seating"
	"github.com/MahjongRepository/ronin/backend/lobby/internal/socket"
	"github.com/MahjongRepository/ronin/backend/lobby/internal/tournament"
	"github.com/MahjongRepository/ronin/backend/lobby/internal/web"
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
	RankedWait                 time.Duration

	CookieSecure  bool
	SessionCookie string
	BcryptRounds  int
	SMTP          mail.Config
	LogLevel      slog.Level
	LogJSON       bool
	Version       string
	Commit        string

	Now func() time.Time
}

const devVersion = "dev"

func (c Config) DevMode() bool {
	return c.Version == devVersion
}

type App struct {
	db     *database.DB
	site   *web.Site
	mux    *http.ServeMux
	router *account.Router

	sockets     *socket.Server
	seating     *seating.Seating
	tournaments *tournament.Tournaments

	loops     []func(context.Context)
	running   sync.WaitGroup
	stopLoops context.CancelFunc
}

func New(ctx context.Context, cfg Config, logger *slog.Logger) (*App, error) {
	site, err := web.New(web.Config{
		AllowedHosts:       cfg.AllowedHosts,
		CORSOrigins:        cfg.CORSOrigins,
		PublicOrigin:       cfg.WSAllowedOrigin,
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

	credentialSockets := account.NewSockets()
	accounts, err := account.New(ctx, conn, site, credentialSockets, account.Config{
		BcryptCost:      cfg.BcryptRounds,
		CookieSecure:    cfg.CookieSecure,
		SessionCookie:   cfg.SessionCookie,
		DevMode:         cfg.DevMode(),
		WSAllowedOrigin: cfg.WSAllowedOrigin,
		PublicOrigin:    cfg.WSAllowedOrigin,
		SendMail:        mail.NewSender(cfg.SMTP, logger).Send,
		Now:             cfg.Now,
	}, logger)
	if err != nil {
		return nil, errors.Join(err, conn.Close())
	}

	mux := http.NewServeMux()
	router := account.NewRouter(mux, accounts)
	router.Public("GET /health", health(cfg))
	accounts.Register(router)
	gameServer := gameserver.New(cfg.GameServerURL, cfg.InternalAPISecret, logger)
	sockets := socket.NewServer(accounts, logger)
	games.New(conn, accounts, site, gameServer, games.Config{
		ReplayDir:       cfg.ReplayDir,
		GameServerWSURL: cfg.GameServerWSURL,
		GameClientURL:   cfg.GameClientURL,
		OnSeatHandedOut: func(userID string) { sockets.TakePlace(userID, "") },
	}, logger).Register(router)
	monitoring.New(conn, gameServer, cfg.MetricsDBPath, site, logger).Register(router)
	seats := seating.New(conn, gameServer, sockets, site, seating.Config{
		GameServerWSURL:          cfg.GameServerWSURL,
		GameClientURL:            cfg.GameClientURL,
		PlayingGamesPollInterval: cfg.PlayingGamesPollInterval,
		RankedWait:               cfg.RankedWait,
	}, logger)
	seats.Register(router)
	tournaments, err := tournament.New(ctx, tournament.Deps{
		DB:           conn,
		GameServer:   gameServer,
		Seating:      seats,
		Sockets:      sockets,
		Site:         site,
		PollInterval: cfg.TournamentGamePollInterval,
	}, logger)
	if err != nil {
		return nil, errors.Join(err, conn.Close())
	}

	tournaments.Register(router)
	err = site.Register(router.Public)
	if err != nil {
		return nil, errors.Join(err, conn.Close())
	}

	return &App{
		db: conn, site: site, mux: mux, router: router, sockets: sockets, seating: seats,
		tournaments: tournaments, loops: slices.Concat(seats.Loops(), tournaments.Loops(), accounts.Loops()),
	}, nil
}

func (a *App) Router() *account.Router {
	return a.router
}

func (a *App) Seating() *seating.Seating {
	return a.seating
}

func (a *App) Tournaments() *tournament.Tournaments {
	return a.tournaments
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

// Shutdown closes the sockets, stops the background loops and closes the database last, waiting for the
// sockets and loops only until ctx is done.
func (a *App) Shutdown(ctx context.Context) error {
	socketsErr := a.sockets.Shutdown(ctx)
	if a.stopLoops != nil {
		a.stopLoops()
	}

	startsErr := waitUntilDone(ctx, "finish the ranked starts", a.seating.WaitForRankedStarts)
	loopsErr := waitUntilDone(ctx, "stop the background loops", a.running.Wait)
	return errors.Join(socketsErr, startsErr, loopsErr, a.db.Close())
}

func waitUntilDone(ctx context.Context, step string, wait func()) error {
	finished := make(chan struct{})
	go func() {
		wait()
		close(finished)
	}()

	select {
	case <-finished:
		return nil
	case <-ctx.Done():
		return fmt.Errorf("%s: %w", step, ctx.Err())
	}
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
