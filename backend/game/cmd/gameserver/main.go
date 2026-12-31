package main

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"flag"
	"fmt"
	"io"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"strings"
	"syscall"
	"time"

	"github.com/MahjongRepository/ronin/backend/game/internal/bots"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine"
	"github.com/MahjongRepository/ronin/backend/game/internal/server"
	"github.com/MahjongRepository/ronin/backend/game/internal/session"
	"github.com/MahjongRepository/ronin/backend/game/internal/store"
	"github.com/MahjongRepository/ronin/backend/internal/logfile"
	"github.com/MahjongRepository/ronin/backend/internal/replayfile"
	"github.com/MahjongRepository/ronin/backend/internal/runprofile"
)

const (
	readHeaderTimeout = 10 * time.Second
	idleTimeout       = 5 * time.Second
	shutdownTimeout   = 14 * time.Second

	savedGamesFlushInterval = time.Second
)

func main() {
	addr := flag.String("addr", "127.0.0.1:8712", "address to listen on")
	profileDir := flag.String("profiledir", "", "write the run's CPU, allocation and mutex profiles and runtime stats here")
	flag.Parse()

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	err := runProfiled(ctx, os.Getenv, *addr, *profileDir)
	stop()

	if err == nil {
		return
	}

	if rest := unlogged(err); rest != nil {
		slog.Error(logStopped, "error", rest)
	}

	os.Exit(1)
}

const logStopped = "game server stopped"

func runProfiled(ctx context.Context, getenv func(string) string, addr, profileDir string) (err error) {
	stopProfiling, err := runprofile.Start(profileDir)
	if err != nil {
		return err
	}
	defer func() { err = errors.Join(err, stopProfiling()) }()

	return run(ctx, getenv, addr)
}

type loggedError struct {
	error
}

// unlogged returns the parts of err that run has not written to its log, such as the log file's
// close error joined to a logged failure, or nil when every part was logged.
func unlogged(err error) error {
	if joined, ok := err.(interface{ Unwrap() []error }); ok {
		parts := joined.Unwrap()
		rest := make([]error, 0, len(parts))
		for _, part := range parts {
			rest = append(rest, unlogged(part))
		}

		return errors.Join(rest...)
	}

	if _, logged := errors.AsType[loggedError](err); logged {
		return nil
	}

	return err
}

func run(ctx context.Context, getenv func(string) string, addr string) (err error) {
	cfg, err := loadConfig(getenv)
	if err != nil {
		return fmt.Errorf("config: %w", err)
	}

	logger, closeLog, err := logfile.NewLogger(cfg.logDir, cfg.logLevel, cfg.logJSON)
	if err != nil {
		return err
	}
	defer func() { err = errors.Join(err, closeLog()) }()

	err = runLogged(ctx, addr, cfg, logger)
	if err != nil {
		logger.Error(logStopped, "error", err)
		return loggedError{err}
	}

	logger.Info(logStopped)
	return nil
}

func runLogged(ctx context.Context, addr string, cfg config, logger *slog.Logger) (err error) {
	storeCtx, cancelStore := context.WithCancel(context.WithoutCancel(ctx))
	defer cancelStore()
	db, err := store.Open(storeCtx, cfg.databasePath, logger)
	if err != nil {
		return fmt.Errorf("open database: %w", err)
	}
	defer func() { err = errors.Join(err, db.Close()) }()

	var liveGames *store.LiveGames
	if cfg.saveGames {
		liveGames, err = store.OpenLiveGames(storeCtx, liveGamesPath(cfg.databasePath), logger)
		if err != nil {
			return fmt.Errorf("open live games database: %w", err)
		}
		defer func() { err = errors.Join(err, liveGames.Close()) }()
		defer liveGames.FlushEvery(storeCtx, savedGamesFlushInterval)()
	}

	listener, err := (&net.ListenConfig{}).Listen(ctx, "tcp", addr)
	if err != nil {
		return fmt.Errorf("listen on %s: %w", addr, err)
	}

	host := startBots(storeCtx, cfg.botBinary, logger)
	if host != nil {
		defer host.Close()
	}

	srv, err := startServer(storeCtx, cfg, db, liveGames, host, logger)
	if err != nil {
		return errors.Join(err, listener.Close())
	}

	return serve(ctx, listener, srv, logger, cancelStore)
}

func liveGamesPath(databasePath string) string {
	extension := filepath.Ext(databasePath)
	return strings.TrimSuffix(databasePath, extension) + "-live" + extension
}

func startBots(ctx context.Context, path string, logger *slog.Logger) *bots.Host {
	if path == "" {
		return nil
	}

	host, err := bots.Start(ctx, path, logger)
	if err != nil {
		logger.Warn("server-run bots are off", "path", path, "error", err)
		return nil
	}

	logger.Info("server-run bots are ready", "levels", host.Levels())
	return host
}

func startServer(
	storeCtx context.Context, cfg config, db *store.DB, liveGames *store.LiveGames, host *bots.Host, logger *slog.Logger,
) (*server.Server, error) {
	srv, manager, err := newServer(storeCtx, cfg, db, liveGames, host, logger)
	if err != nil {
		return nil, err
	}

	restored, err := manager.Restore(storeCtx)
	if err != nil {
		return nil, err
	}

	closed, err := db.CloseUnfinished(storeCtx, time.Now(), restored)
	if err != nil {
		return nil, err
	}

	logger.Info("restored saved games", "count", len(restored), "saving_games", cfg.saveGames)
	logger.Info("closed unfinished games", "count", closed)
	return srv, nil
}

func newServer(
	storeCtx context.Context, cfg config, db *store.DB, liveGames *store.LiveGames, host *bots.Host, logger *slog.Logger,
) (*server.Server, *session.Manager, error) {
	var build string
	if liveGames != nil {
		var err error
		build, err = runningBuild()
		if err != nil {
			return nil, nil, fmt.Errorf("identify the running build: %w", err)
		}
	}

	replays := replayfile.New(cfg.replayDir)
	sessionCfg := session.Config{
		Timing:    session.DefaultTiming(),
		Capacity:  cfg.capacity,
		Build:     build,
		LiveGames: liveGames,
		DB:        db,
		Replays:   replays,
		Logger:    logger,

		DiscardHold: cfg.discardHold,
		Pick:        session.RandomPick,
		MoveDelay:   session.RandomMoveDelay,
		BotSticker:  session.RandomBotSticker,
	}
	if host != nil {
		sessionCfg.Bots = host
	}

	manager, err := session.New(storeCtx, sessionCfg)
	if err != nil {
		return nil, nil, fmt.Errorf("start session: %w", err)
	}

	srv, err := server.New(server.Config{
		Session:        manager,
		Replays:        replays,
		InternalSecret: cfg.internalSecret,
		CORSOrigins:    cfg.corsOrigins,
		Version:        cfg.version,
		Commit:         cfg.commit,
		Logger:         logger,
		Socket:         cfg.socket,
		AnalyzeHand:    engine.AnalyzeHand,
	})
	if err != nil {
		return nil, nil, fmt.Errorf("start server: %w", err)
	}

	return srv, manager, nil
}

func runningBuild() (build string, err error) {
	path, err := os.Executable()
	if err != nil {
		return "", err
	}

	executable, err := os.Open(path)
	if err != nil {
		return "", err
	}
	defer func() { err = errors.Join(err, executable.Close()) }()

	hash := sha256.New()
	_, err = io.Copy(hash, executable)
	if err != nil {
		return "", fmt.Errorf("read %s: %w", path, err)
	}

	return hex.EncodeToString(hash.Sum(nil)), nil
}

func serve(
	ctx context.Context, listener net.Listener, srv *server.Server, logger *slog.Logger, cancelStore func(),
) error {
	addr := listener.Addr().String()
	httpServer := &http.Server{
		Handler:           srv.Handler(),
		ReadHeaderTimeout: readHeaderTimeout,
		IdleTimeout:       idleTimeout,
		ErrorLog:          slog.NewLogLogger(logger.Handler(), slog.LevelError),
	}
	serveErr := make(chan error, 1)
	go func() {
		serveErr <- httpServer.Serve(listener)
	}()

	logger.Info("game server ready", "addr", addr)

	var err error
	select {
	case failed := <-serveErr:
		err = fmt.Errorf("serve %s: %w", addr, failed)
	case <-ctx.Done():
		logger.Info("game server stopping")
	}

	shutdownCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), shutdownTimeout)
	defer cancel()
	stopCutting := context.AfterFunc(shutdownCtx, cancelStore)
	defer stopCutting()

	httpDrained := make(chan error, 1)
	go func() {
		httpDrained <- httpServer.Shutdown(shutdownCtx)
	}()

	shutdownErr := srv.Shutdown(shutdownCtx)
	httpErr := <-httpDrained
	if err == nil {
		err = <-serveErr
	}

	if errors.Is(err, http.ErrServerClosed) {
		err = nil
	}

	return errors.Join(err, httpErr, shutdownErr)
}
