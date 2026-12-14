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
	"github.com/MahjongRepository/ronin/backend/game_v2/internal/wire"
)

var errUnreadable = errors.New("replay missing, of an old version or unreadable")

type config struct {
	replayDir      string
	databasePath   string
	skipUnreadable bool
}

type rebuilder struct {
	replays        replayfile.Dir
	skipUnreadable bool
	out            io.Writer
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

	r := rebuilder{replays: replayfile.New(cfg.replayDir), skipUnreadable: cfg.skipUnreadable, out: out}
	games, err := db.CompletedGames(ctx)
	if err != nil {
		return 0, err
	}

	totals, err := r.fold(ctx, games)
	if err != nil {
		return 0, err
	}

	foldLate := func(late []store.CompletedGame) (store.StatsTotals, error) { return r.fold(ctx, late) }
	return db.ReplacePlayerStats(ctx, gameIDs(games), totals, foldLate)
}

func gameIDs(games []store.CompletedGame) []string {
	ids := make([]string, 0, len(games))
	for _, game := range games {
		ids = append(ids, game.GameID)
	}

	return ids
}

func (r rebuilder) fold(ctx context.Context, games []store.CompletedGame) (store.StatsTotals, error) {
	totals := store.StatsTotals{}
	var refused []error
	for _, game := range games {
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}

		seats, err := r.foldGame(game)
		switch {
		case err == nil:
		case r.skipUnreadable && errors.Is(err, errUnreadable):
			_, err = fmt.Fprintf(r.out, "skipped game %s: %v\n", game.GameID, err)
			if err != nil {
				return nil, err
			}

			continue
		default:
			refused = append(refused, fmt.Errorf("game %s: %w", game.GameID, err))
			continue
		}

		for seat, userID := range game.UserIDs {
			if userID == "" {
				continue
			}

			key := store.StatsKey{UserID: userID, GameType: game.GameType}
			totals[key] = totals[key].Merge(seats[seat])
		}
	}

	if len(refused) > 0 {
		return nil, errors.Join(refused...)
	}

	return totals, nil
}

func (r rebuilder) foldGame(game store.CompletedGame) ([]store.PlayerStats, error) {
	compressed, err := r.replays.Read(game.GameID)
	if err != nil {
		return nil, fmt.Errorf("%w: %w", errUnreadable, err)
	}

	content, err := replayfile.Decompress(compressed, wire.MaxReplayBytes)
	if err != nil {
		return nil, fmt.Errorf("%w: %w", errUnreadable, err)
	}

	records, err := wire.DecodeReplay(content)
	if err != nil {
		return nil, fmt.Errorf("%w: %w", errUnreadable, err)
	}

	folded, err := stats.Fold(records[1:])
	if err != nil {
		return nil, err
	}

	if folded.GameID != game.GameID {
		return nil, fmt.Errorf("the replay holds game %s", folded.GameID)
	}

	for seat := range game.UserIDs {
		if seat < 0 || seat >= len(folded.Seats) {
			return nil, fmt.Errorf("standings seat %d is not in the replay", seat)
		}
	}

	return folded.Seats[:], nil
}
