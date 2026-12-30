package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/MahjongRepository/ronin/backend/internal/logfile"
	"github.com/MahjongRepository/ronin/backend/internal/runprofile"
	"github.com/MahjongRepository/ronin/backend/lobby/internal/app"
)

const (
	readHeaderTimeout = 10 * time.Second
	idleTimeout       = 5 * time.Second
	shutdownTimeout   = 14 * time.Second
	logStopped        = "lobby stopped"
)

func main() {
	addr := flag.String("addr", "0.0.0.0:8710", "address to listen on")
	profileDir := flag.String("profiledir", "", "write the run's CPU, allocation and mutex profiles and runtime stats here")
	flag.Parse()

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	err := runProfiled(ctx, os.Getenv, *addr, *profileDir)
	stop()

	if err != nil {
		os.Exit(1)
	}
}

func runProfiled(ctx context.Context, getenv func(string) string, addr, profileDir string) error {
	stopProfiling, err := runprofile.Start(profileDir)
	if err != nil {
		slog.Error(logStopped, "error", err)
		return err
	}

	err = run(ctx, getenv, addr)
	profileErr := stopProfiling()
	if profileErr != nil {
		slog.Error("write the run's profiles", "error", profileErr)
	}

	return errors.Join(err, profileErr)
}

func run(ctx context.Context, getenv func(string) string, addr string) error {
	cfg, err := loadConfig(getenv)
	if err != nil {
		slog.Error(logStopped, "error", fmt.Errorf("config: %w", err))
		return err
	}

	logger, closeLog, err := logfile.NewLogger(cfg.LogDir, cfg.LogLevel, cfg.LogJSON)
	if err != nil {
		slog.Error(logStopped, "error", err)
		return err
	}

	err = runLogged(ctx, addr, cfg, logger)
	if err != nil {
		logger.Error(logStopped, "error", err)
	} else {
		logger.Info(logStopped)
	}

	closeErr := closeLog()
	if closeErr != nil {
		slog.Error("close the log file", "error", closeErr)
	}

	return errors.Join(err, closeErr)
}

func runLogged(ctx context.Context, addr string, cfg app.Config, logger *slog.Logger) error {
	lobby, err := app.New(ctx, cfg, logger)
	if err != nil {
		return err
	}

	listener, err := (&net.ListenConfig{}).Listen(ctx, "tcp", addr)
	if err != nil {
		return errors.Join(fmt.Errorf("listen on %s: %w", addr, err), lobby.Shutdown(ctx))
	}

	return serve(ctx, listener, lobby, logger)
}

func serve(ctx context.Context, listener net.Listener, lobby *app.App, logger *slog.Logger) error {
	addr := listener.Addr().String()
	httpServer := &http.Server{
		Handler:           lobby.Handler(),
		ReadHeaderTimeout: readHeaderTimeout,
		IdleTimeout:       idleTimeout,
		ErrorLog:          slog.NewLogLogger(logger.Handler(), slog.LevelError),
	}
	serveErr := make(chan error, 1)
	go func() {
		serveErr <- httpServer.Serve(listener)
	}()

	lobby.Run(ctx)
	logger.Info("lobby server ready", "addr", addr)

	var err error
	select {
	case failed := <-serveErr:
		err = fmt.Errorf("serve %s: %w", addr, failed)
	case <-ctx.Done():
		logger.Info("lobby stopping")
	}

	shutdownCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), shutdownTimeout)
	defer cancel()

	httpErr := httpServer.Shutdown(shutdownCtx)
	lobbyErr := lobby.Shutdown(shutdownCtx)
	if err == nil {
		err = <-serveErr
	}

	if errors.Is(err, http.ErrServerClosed) {
		err = nil
	}

	return errors.Join(err, httpErr, lobbyErr)
}
