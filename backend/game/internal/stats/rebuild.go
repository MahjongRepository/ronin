package stats

import (
	"context"
	"errors"
	"fmt"
	"io"

	"github.com/MahjongRepository/ronin/backend/game/internal/store"
	"github.com/MahjongRepository/ronin/backend/game/internal/wire"
	"github.com/MahjongRepository/ronin/backend/internal/playerstats"
	"github.com/MahjongRepository/ronin/backend/internal/replayfile"
)

var ErrUnreadable = errors.New("replay missing, of an old version or unreadable")

// Rebuilder folds the stored replays of completed games into player counters. With SkipUnreadable a
// game whose replay is ErrUnreadable is left out and named on Out; otherwise it fails the fold.
type Rebuilder struct {
	Replays        replayfile.Dir
	SkipUnreadable bool
	Out            io.Writer
}

// Rebuild replaces every player_stats row with the fold of every completed game's replay, all or
// none, and returns the rows written. A game completing meanwhile is counted once.
func (r Rebuilder) Rebuild(ctx context.Context, db *store.DB) (int, error) {
	games, err := db.CompletedGames(ctx)
	if err != nil {
		return 0, err
	}

	totals, err := r.Fold(ctx, games)
	if err != nil {
		return 0, err
	}

	foldLate := func(late []store.CompletedGame) (store.StatsTotals, error) { return r.Fold(ctx, late) }
	return db.ReplacePlayerStats(ctx, GameIDs(games), totals, foldLate)
}

func GameIDs(games []store.CompletedGame) []string {
	ids := make([]string, 0, len(games))
	for _, game := range games {
		ids = append(ids, game.GameID)
	}

	return ids
}

// Fold sums the counters of games' replays per account and game type; every game failing it is
// named in the joined error.
func (r Rebuilder) Fold(ctx context.Context, games []store.CompletedGame) (store.StatsTotals, error) {
	totals := store.StatsTotals{}
	var refused []error
	for _, game := range games {
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}

		seats, err := r.foldGame(game)
		switch {
		case err == nil:
		case r.SkipUnreadable && errors.Is(err, ErrUnreadable):
			_, err = fmt.Fprintf(r.Out, "skipped game %s: %v\n", game.GameID, err)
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

func (r Rebuilder) foldGame(game store.CompletedGame) ([]playerstats.Stats, error) {
	compressed, err := r.Replays.Read(game.GameID)
	if err != nil {
		return nil, fmt.Errorf("%w: %w", ErrUnreadable, err)
	}

	content, err := replayfile.Decompress(compressed, wire.MaxReplayBytes)
	if err != nil {
		return nil, fmt.Errorf("%w: %w", ErrUnreadable, err)
	}

	records, err := wire.DecodeReplay(content)
	if err != nil {
		return nil, fmt.Errorf("%w: %w", ErrUnreadable, err)
	}

	folded, err := Fold(records[1:])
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
