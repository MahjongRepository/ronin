package main

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log/slog"
	"os"
	"slices"

	"github.com/MahjongRepository/ronin/backend/game/internal/store"
	"github.com/MahjongRepository/ronin/backend/game/internal/wire"
	"github.com/MahjongRepository/ronin/backend/internal/replayfile"
)

type config struct {
	replayDir    string
	databasePath string
	dryRun       bool
}

type renamed struct {
	games int
	seats int
}

func renameBots(ctx context.Context, cfg config, logger *slog.Logger, out io.Writer) (done renamed, err error) {
	_, err = os.Stat(cfg.databasePath)
	if err != nil {
		return renamed{}, err
	}

	replayDir, err := os.Stat(cfg.replayDir)
	if err != nil {
		return renamed{}, err
	}
	if !replayDir.IsDir() {
		return renamed{}, fmt.Errorf("%s is not a directory", cfg.replayDir)
	}

	db, err := store.Open(ctx, cfg.databasePath, logger)
	if err != nil {
		return renamed{}, err
	}
	defer func() { err = errors.Join(err, db.Close()) }()

	games, err := db.BotRenames(ctx)
	if err != nil {
		return renamed{}, err
	}

	replays := replayfile.New(cfg.replayDir)
	var failed []error
	for _, game := range games {
		if ctx.Err() != nil {
			return done, errors.Join(append(failed, ctx.Err())...)
		}

		gameErr := renameGame(ctx, db, replays, game, cfg.dryRun)
		if gameErr != nil {
			failed = append(failed, fmt.Errorf("game %s: %w", game.GameID, gameErr))
			continue
		}

		done.games++
		done.seats += len(game.Seats)
		for _, seat := range game.Seats {
			_, err = fmt.Fprintf(out, "game %s seat %d: %s -> %s\n", game.GameID, seat.Seat, seat.Old, seat.New)
			if err != nil {
				return done, errors.Join(append(failed, err)...)
			}
		}
	}

	return done, errors.Join(failed...)
}

func renameGame(ctx context.Context, db *store.DB, replays replayfile.Dir, game store.BotRenames, dryRun bool) error {
	if game.RowErr != nil {
		return game.RowErr
	}

	compressed, err := replays.Read(game.GameID)
	hasReplay := err == nil
	if err != nil && (game.Completed || !errors.Is(err, fs.ErrNotExist)) {
		return err
	}

	var content []byte
	if hasReplay {
		content, err = replayfile.Decompress(compressed, wire.MaxReplayBytes)
		if err != nil {
			return err
		}

		content, err = renamePlayers(content, game)
		if err != nil {
			return err
		}
	}

	if dryRun {
		return nil
	}

	if hasReplay {
		err = replays.Save(game.GameID, content)
		if err != nil {
			return err
		}
	}

	return db.RenameBots(ctx, game)
}

func renamePlayers(content []byte, game store.BotRenames) ([]byte, error) {
	records, err := wire.DecodeReplay(content)
	if err != nil {
		return nil, err
	}

	unchanged, err := wire.EncodeReplay(records)
	if err != nil {
		return nil, err
	}
	if !bytes.Equal(unchanged, content) {
		return nil, errors.New("the replay cannot be rewritten without loss")
	}

	start := slices.IndexFunc(records, func(record wire.Map) bool {
		event, _ := record.Int(wire.KeyEventType)
		return wire.EventType(event) == wire.EventGameStarted
	})
	if start < 0 {
		return nil, errors.New("the replay holds no game start")
	}

	gameID, _ := records[start].Str(wire.KeyGameID)
	if gameID != game.GameID {
		return nil, fmt.Errorf("the replay holds game %s", gameID)
	}

	players, _ := records[start].Get(wire.KeyPlayers)
	for _, seat := range game.Seats {
		err = renamePlayer(players, seat)
		if err != nil {
			return nil, err
		}
	}

	return wire.EncodeReplay(records)
}

func renamePlayer(players wire.Value, rename store.SeatRename) error {
	entries, _ := players.(wire.Array)
	for _, entry := range entries {
		player, _ := entry.(wire.Map)
		seat, hasSeat := player.Int(wire.KeySeat)
		if !hasSeat || seat != rename.Seat {
			continue
		}

		name, _ := player.Str(wire.KeyName)
		if name != rename.Old && name != rename.New {
			return fmt.Errorf("the replay names seat %d %s, its row %s", rename.Seat, name, rename.Old)
		}

		i := slices.IndexFunc(player, func(f wire.Field) bool { return f.Key == wire.KeyName })
		player[i].Value = wire.Str(rename.New)
		return nil
	}

	return fmt.Errorf("the replay has no seat %d", rename.Seat)
}
