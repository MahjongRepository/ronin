package account

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"net/http"
	"slices"

	"github.com/MahjongRepository/ronin/backend/internal/achievements"
	"github.com/MahjongRepository/ronin/backend/lobby/internal/db"
	"github.com/MahjongRepository/ronin/backend/lobby/internal/web"
)

const selectAccountStateSQL = "SELECT players.character, coalesce(player_achievements.data, '[]'), " +
	"coalesce(achievement_marks.last_visit_day, 0), coalesce(achievement_marks.visit_days, 0), " +
	"coalesce(achievement_marks.best_visit_streak, 0), coalesce(achievement_marks.seen, x'') " +
	"FROM players " +
	"LEFT JOIN player_achievements ON player_achievements.user_id = players.id " +
	"LEFT JOIN achievement_marks ON achievement_marks.user_id = players.id " +
	"WHERE players.id = ?"

type accountState struct {
	Character    *int64
	Progress     achievements.Progress
	LastVisitDay int64
	Visits       achievements.Visits
	Seen         achievements.IDSet
}

func scanAccountState(row *sql.Row) (accountState, error) {
	var state accountState
	var progress []byte
	err := row.Scan(&state.Character, &progress, &state.LastVisitDay, &state.Visits.Days, &state.Visits.BestStreak, &state.Seen)
	if err != nil {
		return state, fmt.Errorf("read an account's state: %w", err)
	}

	if err = json.Unmarshal(progress, &state.Progress); err != nil {
		return state, fmt.Errorf("decode an account's achievement progress: %w", err)
	}

	return state, nil
}

func (s accountState) evaluate() achievements.Evaluation {
	return achievements.Evaluate(s.Progress, s.Visits)
}

func (s accountState) hasNewAchievements() bool {
	return len(s.evaluate().Unlocked.Without(s.Seen)) > 0
}

func (a *Accounts) accountState(ctx context.Context, userID string) (accountState, error) {
	return scanAccountState(a.readAccountState.QueryRowContext(ctx, userID))
}

func (a *Accounts) accountStateAfterVisit(ctx context.Context, userID string) (accountState, error) {
	state, err := a.accountState(ctx, userID)
	today := a.cfg.Now().Unix() / daySeconds
	if err != nil || state.LastVisitDay >= today {
		return state, err
	}

	if err = recordVisit(ctx, a.db, userID, today); err != nil {
		return state, err
	}

	return a.accountState(ctx, userID)
}

const recordVisitSQL = `INSERT INTO achievement_marks (user_id, last_visit_day, visit_days, visit_streak, best_visit_streak)
VALUES (?, ?, 1, 1, 1)
ON CONFLICT (user_id) DO UPDATE SET
    last_visit_day = excluded.last_visit_day,
    visit_days = visit_days + 1,
    visit_streak = iif(last_visit_day = excluded.last_visit_day - 1, visit_streak + 1, 1),
    best_visit_streak = max(best_visit_streak, iif(last_visit_day = excluded.last_visit_day - 1, visit_streak + 1, 1))
WHERE last_visit_day < excluded.last_visit_day`

func recordVisit(ctx context.Context, conn *sql.DB, userID string, utcDay int64) error {
	err := db.Write(ctx, conn, func(tx *sql.Tx) error {
		_, err := tx.ExecContext(ctx, recordVisitSQL, userID, utcDay)
		return err
	})
	if err != nil {
		return fmt.Errorf("record a visit: %w", err)
	}

	return nil
}

type achievementsAnswer struct {
	Guest    bool                     `json:"guest"`
	Unlocked int                      `json:"unlocked"`
	Total    int                      `json:"total"`
	Groups   []achievementGroupAnswer `json:"groups"`
}

type achievementGroupAnswer struct {
	ID      int                       `json:"id"`
	Series  []achievementSeriesAnswer `json:"series"`
	Singles []any                     `json:"singles"`
}

type achievementSeriesAnswer struct {
	ID     int                      `json:"id"`
	Value  int                      `json:"value"`
	Grades []achievementGradeAnswer `json:"grades"`
}

type achievementGradeAnswer struct {
	ID       int               `json:"id"`
	Target   int               `json:"target"`
	Tier     achievements.Tier `json:"tier"`
	Unlocked bool              `json:"unlocked"`
	New      bool              `json:"new"`
}

type achievementSingleAnswer struct {
	achievementGradeAnswer

	Value int   `json:"value"`
	Parts []int `json:"parts,omitempty"`
}

type lockedSecretAnswer struct {
	Secret bool `json:"secret"`
}

func achievementsAnswerOf(state accountState) achievementsAnswer {
	evaluation := state.evaluate()
	answer := achievementsAnswer{Groups: []achievementGroupAnswer{}}
	gradeAnswer := func(id, target int, tier achievements.Tier) achievementGradeAnswer {
		unlocked := evaluation.Unlocked.Has(id)
		answer.Total++
		if unlocked {
			answer.Unlocked++
		}

		return achievementGradeAnswer{
			ID: id, Target: target, Tier: tier, Unlocked: unlocked, New: unlocked && !state.Seen.Has(id),
		}
	}

	for _, group := range achievements.Catalogue() {
		groupAnswer := achievementGroupAnswer{ID: group.ID, Series: []achievementSeriesAnswer{}, Singles: []any{}}
		for _, series := range group.Series {
			seriesAnswer := achievementSeriesAnswer{ID: series.ID(), Value: evaluation.Values[series.ID()]}
			for _, grade := range series.Grades {
				seriesAnswer.Grades = append(seriesAnswer.Grades, gradeAnswer(grade.ID, grade.Target, grade.Tier))
			}

			groupAnswer.Series = append(groupAnswer.Series, seriesAnswer)
		}

		for _, single := range group.Singles {
			singleAnswer := achievementSingleAnswer{
				achievementGradeAnswer: gradeAnswer(single.ID, single.Target, single.Tier),
				Value:                  evaluation.Values[single.ID],
				Parts:                  single.Parts,
			}
			if single.Secret && !singleAnswer.Unlocked {
				groupAnswer.Singles = append(groupAnswer.Singles, lockedSecretAnswer{Secret: true})
				continue
			}

			groupAnswer.Singles = append(groupAnswer.Singles, singleAnswer)
		}

		answer.Groups = append(answer.Groups, groupAnswer)
	}

	return answer
}

func (a *Accounts) achievements(w http.ResponseWriter, r *http.Request, p *Principal) {
	if p.IsGuest {
		answer := achievementsAnswerOf(accountState{})
		answer.Guest = true
		web.NoStoreJSON(w, http.StatusOK, answer)

		return
	}

	state, err := a.accountState(r.Context(), p.UserID)
	if err != nil {
		a.site.Fail(w, r, err)
		return
	}

	web.NoStoreJSON(w, http.StatusOK, achievementsAnswerOf(state))
}

func unlockedCatalogueIDs(unlocked achievements.IDSet) []int {
	var ids []int
	for _, group := range achievements.Catalogue() {
		for _, series := range group.Series {
			for _, grade := range series.Grades {
				if unlocked.Has(grade.ID) {
					ids = append(ids, grade.ID)
				}
			}
		}

		for _, single := range group.Singles {
			if unlocked.Has(single.ID) {
				ids = append(ids, single.ID)
			}
		}
	}

	return ids
}

func (a *Accounts) markAchievementsSeen(ctx context.Context, userID string, postedIDs []int) (state accountState, err error) {
	err = db.Write(ctx, a.db, func(tx *sql.Tx) error {
		var txErr error
		state, txErr = scanAccountState(tx.StmtContext(ctx, a.readAccountState).QueryRowContext(ctx, userID))
		if txErr != nil {
			return txErr
		}

		shownIDs := slices.DeleteFunc(unlockedCatalogueIDs(state.evaluate().Unlocked), func(id int) bool {
			return !slices.Contains(postedIDs, id)
		})
		state.Seen = state.Seen.With(shownIDs...)
		_, txErr = tx.ExecContext(ctx, "INSERT INTO achievement_marks (user_id, seen) VALUES (?, ?) "+
			"ON CONFLICT (user_id) DO UPDATE SET seen = excluded.seen", userID, []byte(state.Seen))
		return txErr
	})
	if err != nil {
		return state, fmt.Errorf("mark achievements seen: %w", err)
	}

	return state, nil
}

type achievementsSeenAnswer struct {
	HasNewAchievements bool `json:"has_new_achievements"`
}

func (a *Accounts) achievementsSeen(w http.ResponseWriter, r *http.Request, p *Principal) {
	body, account, ok := a.accountForSetting(w, r, p)
	if !ok {
		return
	}

	postedIDs, ok := body.integers("ids")
	if !ok {
		web.NoStoreJSON(w, http.StatusBadRequest, web.ErrorAnswer{Error: "invalid_body"})
		return
	}

	state, err := a.markAchievementsSeen(r.Context(), account.UserID, postedIDs)
	if err != nil {
		a.site.Fail(w, r, err)
		return
	}

	web.NoStoreJSON(w, http.StatusOK, achievementsSeenAnswer{HasNewAchievements: state.hasNewAchievements()})
}
