package stats

import (
	"context"
	"errors"
	"fmt"
	"io"
	"maps"
	"slices"

	"github.com/MahjongRepository/ronin/backend/game/internal/store"
	"github.com/MahjongRepository/ronin/backend/game/internal/wire"
	"github.com/MahjongRepository/ronin/backend/internal/achievements"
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

func (r Rebuilder) Rebuild(ctx context.Context, db *store.DB) (int, error) {
	games, err := db.CompletedGames(ctx)
	if err != nil {
		return 0, err
	}

	totals, err := r.Fold(ctx, store.Totals{}, games)
	if err != nil {
		return 0, err
	}

	foldLate := func(onto store.Totals, late []store.CompletedGame) (store.Totals, error) {
		return r.Fold(ctx, onto, late)
	}
	return db.ReplacePlayerTotals(ctx, GameIDs(games), totals, foldLate)
}

func GameIDs(games []store.CompletedGame) []string {
	ids := make([]string, 0, len(games))
	for _, game := range games {
		ids = append(ids, game.GameID)
	}

	return ids
}

func (r Rebuilder) Fold(ctx context.Context, onto store.Totals, games []store.CompletedGame) (store.Totals, error) {
	totals := store.Totals{
		Stats: store.StatsTotals{}, RecentPlaces: store.RecentPlacesTotals{}, TournamentStats: store.TournamentStatsTotals{},
		Achievements: map[string]achievements.Record{},
	}
	maps.Copy(totals.Stats, onto.Stats)
	maps.Copy(totals.RecentPlaces, onto.RecentPlaces)
	maps.Copy(totals.TournamentStats, onto.TournamentStats)
	maps.Copy(totals.Achievements, onto.Achievements)
	var refused []error
	for _, game := range games {
		if ctx.Err() != nil {
			return store.Totals{}, ctx.Err()
		}

		seatStats, seatAchievements, err := r.foldGame(game)
		switch {
		case err == nil:
		case r.SkipUnreadable && errors.Is(err, ErrUnreadable):
			_, err = fmt.Fprintf(r.Out, "skipped game %s: %v\n", game.GameID, err)
			if err != nil {
				return store.Totals{}, err
			}

			continue
		default:
			refused = append(refused, fmt.Errorf("game %s: %w", game.GameID, err))
			continue
		}

		for _, seat := range slices.Sorted(maps.Keys(game.Credits)) {
			credit := game.Credits[seat]
			userID := credit.UserID
			if userID == "" {
				continue
			}

			key := store.StatsKey{UserID: userID, GameType: game.GameType, Opponents: credit.Opponents}
			totals.Stats[key] = totals.Stats[key].Merge(seatStats[seat])
			if !credit.IsLevel() {
				recentKey := store.RecentPlacesKey{UserID: userID, GameType: game.GameType}
				totals.RecentPlaces[recentKey] = totals.RecentPlaces[recentKey].Add(key.Opponents, seatStats[seat])
				if game.TournamentID != "" {
					tournamentKey := store.TournamentStatsKey{TournamentID: game.TournamentID, UserID: userID}
					totals.TournamentStats[tournamentKey] = totals.TournamentStats[tournamentKey].Merge(seatStats[seat])
				}
			}

			if credit.EarnsAchievements() {
				totals.Achievements[userID], _ = totals.Achievements[userID].Add(seatAchievements[seat], store.UTCDay(game.EndedAt))
			}
		}
	}

	if len(refused) > 0 {
		return store.Totals{}, errors.Join(refused...)
	}

	return totals, nil
}

func (r Rebuilder) foldGame(game store.CompletedGame) ([]playerstats.Stats, []achievements.Game, error) {
	compressed, err := r.Replays.Read(game.GameID)
	if err != nil {
		return nil, nil, fmt.Errorf("%w: %w", ErrUnreadable, err)
	}

	content, err := replayfile.Decompress(compressed, wire.MaxReplayBytes)
	if err != nil {
		return nil, nil, fmt.Errorf("%w: %w", ErrUnreadable, err)
	}

	records, err := wire.DecodeReplay(content)
	if err != nil {
		return nil, nil, fmt.Errorf("%w: %w", ErrUnreadable, err)
	}

	folded, err := Fold(records[1:])
	if err != nil {
		return nil, nil, err
	}

	facts, err := ReadAchievements(records[1:])
	if err != nil {
		return nil, nil, err
	}

	if folded.GameID != game.GameID {
		return nil, nil, fmt.Errorf("the replay holds game %s", folded.GameID)
	}

	for seat := range game.Credits {
		if seat < 0 || seat >= len(folded.Seats) {
			return nil, nil, fmt.Errorf("standings seat %d is not in the replay", seat)
		}
	}

	return folded.Seats, facts, nil
}
