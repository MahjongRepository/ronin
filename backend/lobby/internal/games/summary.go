package games

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"slices"
	"time"

	"github.com/MahjongRepository/ronin/backend/internal/database"
)

const (
	endCompleted = "completed"
	endAbandoned = "abandoned"
	endError     = "error"
)

type durationStats struct {
	MeanSeconds   float64 `json:"mean_seconds"`
	MedianSeconds float64 `json:"median_seconds"`
	P90Seconds    float64 `json:"p90_seconds"`
}

type Summary struct {
	Started            int            `json:"started"`
	Completed          int            `json:"completed"`
	Abandoned          int            `json:"abandoned"`
	Error              int            `json:"error"`
	Unfinished         int            `json:"unfinished"`
	CompletedDurations *durationStats `json:"completed_durations"`
}

// SummarizeStartedSince counts the games started at or after since by how each ended, a game with no end
// being unfinished, with the completed games' durations.
func SummarizeStartedSince(ctx context.Context, conn *database.DB, since time.Time) (summary Summary, err error) {
	rows, err := conn.QueryContext(ctx,
		"SELECT end_reason, started_at, ended_at FROM played_games WHERE started_at >= ?", columnTime(since))
	if err != nil {
		return Summary{}, fmt.Errorf("summarize games: %w", err)
	}
	defer func() { err = errors.Join(err, rows.Close()) }()

	var durations []float64
	for rows.Next() {
		var endReason, endedAt sql.NullString
		var startedAt string
		err = rows.Scan(&endReason, &startedAt, &endedAt)
		if err != nil {
			return Summary{}, fmt.Errorf("summarize games: %w", err)
		}

		summary.Started++
		if !endedAt.Valid {
			summary.Unfinished++
			continue
		}

		switch endReason.String {
		case endCompleted:
			summary.Completed++
			seconds, durationErr := durationSeconds(startedAt, endedAt.String)
			if durationErr != nil {
				return Summary{}, durationErr
			}

			durations = append(durations, seconds)
		case endAbandoned:
			summary.Abandoned++
		case endError:
			summary.Error++
		}
	}

	if err = rows.Err(); err != nil {
		return Summary{}, fmt.Errorf("summarize games: %w", err)
	}

	summary.CompletedDurations = durationStatsOf(durations)
	return summary, nil
}

func durationSeconds(startedAt, endedAt string) (float64, error) {
	start, err := parseStoredTime(startedAt)
	if err != nil {
		return 0, fmt.Errorf("game start %q: %w", startedAt, err)
	}

	end, err := parseStoredTime(endedAt)
	if err != nil {
		return 0, fmt.Errorf("game end %q: %w", endedAt, err)
	}

	return float64(end.Sub(start).Microseconds()) / 1e6, nil
}

func durationStatsOf(durations []float64) *durationStats {
	if len(durations) == 0 {
		return nil
	}

	slices.Sort(durations)
	var total float64
	for _, d := range durations {
		total += d
	}

	return &durationStats{
		MeanSeconds:   total / float64(len(durations)),
		MedianSeconds: nearestRankPercentile(durations, 50),
		P90Seconds:    nearestRankPercentile(durations, 90),
	}
}

func nearestRankPercentile(sorted []float64, percent int) float64 {
	rank := max((percent*len(sorted)+99)/100, 1)
	return sorted[rank-1]
}

func columnTime(t time.Time) string {
	utc := t.UTC()
	layout := "2006-01-02T15:04:05"
	if utc.Nanosecond()/int(time.Microsecond) != 0 {
		layout += ".000000"
	}

	return utc.Format(layout) + "+00:00"
}
