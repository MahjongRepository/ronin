package tournament

import (
	"context"
	"errors"
	"time"
)

type gameEnded struct {
	Type      string        `json:"type"`
	GameID    string        `json:"game_id"`
	Players   []string      `json:"players"`
	EndedAt   float64       `json:"ended_at"`
	EndReason string        `json:"end_reason"`
	Result    []resultEntry `json:"result"`
}

func (t *Tournaments) pollGameEnds(ctx context.Context) {
	ticker := time.NewTicker(t.pollInterval)
	defer ticker.Stop()

	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}

		if err := t.PollOnce(ctx); err != nil && ctx.Err() == nil {
			t.log.Error("tournament game end poll failed", "error", err)
		}
	}
}

// PollOnce finishes every watched game whose played_games row has ended and publishes its game_ended;
// only the pass whose update finished the tournament_games row publishes, so a game ends once.
func (t *Tournaments) PollOnce(ctx context.Context) error {
	var failed []error
	for _, g := range t.trackedGames() {
		if ctx.Err() != nil {
			return errors.Join(append(failed, ctx.Err())...)
		}

		if err := t.pollGame(ctx, g); err != nil {
			failed = append(failed, err)
		}
	}

	return errors.Join(failed...)
}

func (t *Tournaments) pollGame(ctx context.Context, g game) error {
	end, err := findGameEnd(ctx, t.db, g.GameID)
	if err != nil || end == nil {
		return err
	}

	finished, err := finishGame(ctx, t.db, g.GameID, *end)
	if err != nil {
		return err
	}

	t.endTracked(g, *end, finished)
	if finished {
		t.log.Info("tournament game ended", "tournament_id", g.TournamentID, "game_id", g.GameID, "end_reason", end.EndReason)
	}

	return nil
}

func (t *Tournaments) trackedGames() []game {
	t.mu.Lock()
	defer t.mu.Unlock()

	games := make([]game, 0, len(t.tracked))
	for _, g := range t.tracked {
		games = append(games, g)
	}

	return games
}

func (t *Tournaments) endTracked(g game, end gameEnd, finished bool) {
	t.mu.Lock()
	defer t.mu.Unlock()

	delete(t.tracked, g.GameID)
	if !finished {
		return
	}

	result := publicResult(end.Standings)
	t.publishLocked(g.TournamentID, gameEnded{
		Type: "game_ended", GameID: g.GameID, Players: g.Players, EndedAt: end.EndedAt, EndReason: end.EndReason,
		Result: result,
	}, nil)
	t.sayLocked(g.TournamentID, chatEntry{
		Type: "notice", Notice: "game_ended", Players: g.Players, EndReason: end.EndReason, Result: result,
	})
}

func (t *Tournaments) untrackTournament(tournamentID string) {
	t.mu.Lock()
	defer t.mu.Unlock()

	for gameID, g := range t.tracked {
		if g.TournamentID == tournamentID {
			delete(t.tracked, gameID)
		}
	}
}
