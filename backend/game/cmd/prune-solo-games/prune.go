package main

import (
	"context"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log/slog"
	"os"

	"github.com/MahjongRepository/ronin/backend/game/internal/stats"
	"github.com/MahjongRepository/ronin/backend/game/internal/store"
	"github.com/MahjongRepository/ronin/backend/internal/replayfile"
)

type config struct {
	replayDir      string
	databasePath   string
	apply          bool
	skipUnreadable bool
}

func prune(ctx context.Context, cfg config, logger *slog.Logger, out io.Writer) (err error) {
	_, err = os.Stat(cfg.databasePath)
	if err != nil {
		return err
	}

	replayDir, err := os.Stat(cfg.replayDir)
	if err != nil {
		return err
	}
	if !replayDir.IsDir() {
		return fmt.Errorf("%s is not a directory", cfg.replayDir)
	}

	db, err := store.Open(ctx, cfg.databasePath, logger)
	if err != nil {
		return err
	}
	defer func() { err = errors.Join(err, db.Close()) }()

	solo, err := db.SoloGames(ctx)
	if err != nil {
		return err
	}

	err = list(out, solo)
	if err != nil || !cfg.apply {
		return err
	}

	err = db.RequireAccountsView(ctx)
	if err != nil {
		return fmt.Errorf("nothing changed: %w", err)
	}

	replays := replayfile.New(cfg.replayDir)
	err = requireStoredReplay(ctx, db, replays, cfg.replayDir, solo)
	if err != nil {
		return err
	}

	return deleteAndRebuild(ctx, db, replays, cfg.skipUnreadable, out, solo)
}

var errNoStoredReplay = errors.New("no kept completed game's replay is in the replay directory")

func requireStoredReplay(
	ctx context.Context, db *store.DB, replays replayfile.Dir, dir string, solo []store.SoloGame,
) error {
	games, err := db.CompletedGames(ctx)
	if err != nil {
		return err
	}

	pruned := make(map[string]bool, len(solo))
	for _, game := range solo {
		pruned[game.GameID] = true
	}

	kept := 0
	for _, game := range games {
		if pruned[game.GameID] {
			continue
		}

		kept++
		_, readErr := replays.Read(game.GameID)
		if readErr == nil {
			return nil
		}
	}

	if kept == 0 {
		return nil
	}

	return fmt.Errorf("%s holds none of the %d kept completed games' replays, is it the right -replay-dir? %w",
		dir, kept, errNoStoredReplay)
}

func list(out io.Writer, solo []store.SoloGame) error {
	completed := 0
	for _, game := range solo {
		state := "not completed"
		if game.Completed {
			state = "completed"
			completed++
		}

		_, err := fmt.Fprintf(out, "%s %s\n", game.GameID, state)
		if err != nil {
			return err
		}
	}

	_, err := fmt.Fprintf(out, "solo games: %d (%d completed, %d not completed)\n",
		len(solo), completed, len(solo)-completed)
	return err
}

func deleteAndRebuild(
	ctx context.Context, db *store.DB, replays replayfile.Dir, skipUnreadable bool, out io.Writer, solo []store.SoloGame,
) error {
	err := removeReplays(replays, solo, out)
	if err != nil {
		return fmt.Errorf("nothing deleted from the database, run -apply again: %w", err)
	}

	ids := make([]string, 0, len(solo))
	for _, game := range solo {
		ids = append(ids, game.GameID)
	}

	err = db.DeleteGames(ctx, ids)
	if err != nil {
		return fmt.Errorf("the replays are removed, the rows are kept, run -apply again: %w", err)
	}

	_, err = fmt.Fprintf(out, "deleted %d played_games rows\n", len(ids))
	if err != nil {
		return err
	}

	r := stats.Rebuilder{Replays: replays, SkipUnreadable: skipUnreadable, Out: out}
	written, err := r.Rebuild(ctx, db)
	if err != nil {
		return fmt.Errorf("the games are deleted, player_stats and player_achievements still count them, "+
			"run -apply again: %w", err)
	}

	_, err = fmt.Fprintf(out, "player_stats: %d rows written\n", written)
	return err
}

func removeReplays(replays replayfile.Dir, solo []store.SoloGame, out io.Writer) error {
	removed := 0
	for _, game := range solo {
		err := replays.Remove(game.GameID)
		switch {
		case err == nil:
			removed++
		case errors.Is(err, fs.ErrNotExist) && !game.Completed:
		case errors.Is(err, fs.ErrNotExist):
			_, err = fmt.Fprintf(out, "completed game %s has no replay file\n", game.GameID)
			if err != nil {
				return err
			}
		default:
			return err
		}
	}

	_, err := fmt.Fprintf(out, "removed %d replay files\n", removed)
	return err
}
