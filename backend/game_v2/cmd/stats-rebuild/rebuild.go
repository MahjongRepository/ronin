package main

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"os"

	"github.com/MahjongRepository/ronin/backend/game_v2/internal/replayfile"
	"github.com/MahjongRepository/ronin/backend/game_v2/internal/stats"
	"github.com/MahjongRepository/ronin/backend/game_v2/internal/store"
)

type config struct {
	replayDir      string
	databasePath   string
	skipUnreadable bool
}

func rebuild(ctx context.Context, cfg config, logger *slog.Logger, out io.Writer) (written int, err error) {
	_, err = os.Stat(cfg.databasePath)
	if err != nil {
		return 0, err
	}

	replayDir, err := os.Stat(cfg.replayDir)
	if err != nil {
		return 0, err
	}
	if !replayDir.IsDir() {
		return 0, fmt.Errorf("%s is not a directory", cfg.replayDir)
	}

	db, err := store.Open(ctx, cfg.databasePath, logger)
	if err != nil {
		return 0, err
	}
	defer func() { err = errors.Join(err, db.Close()) }()

	r := stats.Rebuilder{Replays: replayfile.New(cfg.replayDir), SkipUnreadable: cfg.skipUnreadable, Out: out}
	return r.Rebuild(ctx, db)
}
