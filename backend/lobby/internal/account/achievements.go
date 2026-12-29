package account

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"slices"
	"time"

	"github.com/MahjongRepository/ronin/backend/internal/achievements"
	"github.com/MahjongRepository/ronin/backend/lobby/internal/db"
	"github.com/MahjongRepository/ronin/backend/lobby/internal/web"
)

const selectAccountStateSQL = "SELECT players.character, coalesce(player_achievements.progress, x''), " +
	"coalesce(player_achievements.days, x''), " +
	"coalesce(achievement_marks.last_visit_day, 0), coalesce(achievement_marks.visit_days, 0), " +
	"coalesce(achievement_marks.best_visit_streak, 0), coalesce(achievement_marks.seen, x''), " +
	"achievement_marks.learn_completed, coalesce(achievement_marks.unlock_days, x'') " +
	"FROM players " +
	"LEFT JOIN player_achievements ON player_achievements.user_id = players.id " +
	"LEFT JOIN achievement_marks ON achievement_marks.user_id = players.id " +
	"WHERE players.id = ?"

type accountState struct {
	Character    *int64
	Games        achievements.Record
	LastVisitDay int64
	Visits       achievements.Visits
	Learning     achievements.Learning
	MarkDays     achievements.Days
	Seen         achievements.IDSet
}

func scanAccountState(row *sql.Row) (accountState, error) {
	var state accountState
	var progress, days, learnCompleted, markDays []byte
	err := row.Scan(&state.Character, &progress, &days, &state.LastVisitDay, &state.Visits.Days, &state.Visits.BestStreak,
		&state.Seen, &learnCompleted, &markDays)
	if err != nil {
		return state, fmt.Errorf("read an account's state: %w", err)
	}

	if state.Games, err = achievements.DecodeRecord(progress, days); err != nil {
		return state, fmt.Errorf("decode an account's achievements: %w", err)
	}

	if state.MarkDays, err = decodeMarkDays(markDays); err != nil {
		return state, fmt.Errorf("decode an account's visit achievements: %w", err)
	}

	if learnCompleted != nil {
		state.Learning.Visited = true
		if err = json.Unmarshal(learnCompleted, &state.Learning.Lessons); err != nil {
			return state, fmt.Errorf("decode an account's finished lessons: %w", err)
		}
	}

	return state, nil
}

func (s accountState) evaluate() achievements.Evaluation {
	return achievements.Evaluate(s.Games.Progress, s.Visits, s.Learning)
}

func (s accountState) hasNewAchievements() bool {
	return len(s.evaluate().Unlocked.Without(s.Seen)) > 0
}

func (a *Accounts) accountState(ctx context.Context, userID string) (accountState, error) {
	return scanAccountState(a.readAccountState.QueryRowContext(ctx, userID))
}

func (a *Accounts) accountStateAfterVisit(ctx context.Context, userID string) (accountState, error) {
	state, err := a.accountState(ctx, userID)
	if err != nil || state.LastVisitDay >= a.today() {
		return state, err
	}

	return a.recordVisit(ctx, userID)
}

const recordVisitSQL = `INSERT INTO achievement_marks (user_id, last_visit_day, visit_days, visit_streak, best_visit_streak)
VALUES (?, ?, 1, 1, 1)
ON CONFLICT (user_id) DO UPDATE SET
    last_visit_day = excluded.last_visit_day,
    visit_days = visit_days + 1,
    visit_streak = iif(last_visit_day = excluded.last_visit_day - 1, visit_streak + 1, 1),
    best_visit_streak = max(best_visit_streak, iif(last_visit_day = excluded.last_visit_day - 1, visit_streak + 1, 1))
WHERE last_visit_day < excluded.last_visit_day`

func (a *Accounts) recordVisit(ctx context.Context, userID string) (state accountState, err error) {
	err = db.Write(ctx, a.db, func(tx *sql.Tx) error {
		_, txErr := tx.ExecContext(ctx, recordVisitSQL, userID, a.today())
		if txErr != nil {
			return txErr
		}

		state, txErr = scanAccountState(tx.StmtContext(ctx, a.readAccountState).QueryRowContext(ctx, userID))
		if txErr != nil {
			return txErr
		}

		return a.dateNewMarks(ctx, tx, userID, &state)
	})
	if err != nil {
		return state, fmt.Errorf("record a visit: %w", err)
	}

	return state, nil
}

func (a *Accounts) today() int64 {
	return a.cfg.Now().Unix() / daySeconds
}

func (a *Accounts) Medals(ctx context.Context, userID string, own bool) (achievements.Medals, error) {
	state, err := a.accountState(ctx, userID)
	if err != nil {
		return achievements.Medals{}, err
	}

	return state.evaluate().Medals(own), nil
}

type achievementsAnswer struct {
	Username string                   `json:"username"`
	Own      bool                     `json:"own"`
	Guest    bool                     `json:"guest"`
	Medals   achievements.Medals      `json:"medals"`
	Unlocked int                      `json:"unlocked"`
	Total    int                      `json:"total"`
	Groups   []achievementGroupAnswer `json:"groups"`
}

type achievementGroupAnswer struct {
	ID      int                       `json:"id"`
	Private bool                      `json:"private"`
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
	Day      string            `json:"day,omitempty"`
	New      bool              `json:"new"`
}

type achievementSingleAnswer struct {
	achievementGradeAnswer

	Value int   `json:"value"`
	Parts []int `json:"parts,omitempty"`
}

type maskedSecretAnswer struct {
	Secret bool              `json:"secret"`
	Tier   achievements.Tier `json:"tier,omitempty"`
}

func maskedSecret(single achievementSingleAnswer) maskedSecretAnswer {
	if !single.Unlocked {
		return maskedSecretAnswer{Secret: true}
	}

	return maskedSecretAnswer{Secret: true, Tier: single.Tier}
}

func (a *Accounts) achievementsAnswerOf(username string, own bool, state accountState) achievementsAnswer {
	evaluation, days := state.evaluate(), state.unlockDays()
	answer := achievementsAnswer{
		Username: username, Own: own, Medals: evaluation.Medals(own), Groups: []achievementGroupAnswer{},
	}
	gradeAnswer := func(id, target int, tier achievements.Tier, datedBy []int) achievementGradeAnswer {
		grade := achievementGradeAnswer{ID: id, Target: target, Tier: tier, Unlocked: evaluation.Unlocked.Has(id)}
		answer.Total++
		if !grade.Unlocked {
			return grade
		}

		answer.Unlocked++
		grade.New = own && !state.Seen.Has(id)
		if day, isKnown := days.Latest(datedBy); isKnown {
			grade.Day = time.Unix(int64(day)*daySeconds, 0).UTC().Format(time.DateOnly)
		}

		return grade
	}

	for _, group := range achievements.Catalogue() {
		if group.Private && !own || group.ID == achievements.LearningGroupID && !a.cfg.DevMode {
			continue
		}

		groupAnswer := achievementGroupAnswer{
			ID: group.ID, Private: group.Private, Series: []achievementSeriesAnswer{}, Singles: []any{},
		}
		for _, series := range group.Series {
			seriesAnswer := achievementSeriesAnswer{ID: series.ID(), Value: evaluation.Values[series.ID()]}
			for _, grade := range series.Grades {
				seriesAnswer.Grades = append(seriesAnswer.Grades, gradeAnswer(grade.ID, grade.Target, grade.Tier, []int{grade.ID}))
			}

			groupAnswer.Series = append(groupAnswer.Series, seriesAnswer)
		}

		for _, single := range group.Singles {
			datedBy := single.Parts
			if len(datedBy) == 0 {
				datedBy = []int{single.ID}
			}

			singleAnswer := achievementSingleAnswer{
				achievementGradeAnswer: gradeAnswer(single.ID, single.Target, single.Tier, datedBy),
				Value:                  evaluation.Values[single.ID],
				Parts:                  single.Parts,
			}
			if single.Secret && (!own || !singleAnswer.Unlocked) {
				groupAnswer.Singles = append(groupAnswer.Singles, maskedSecret(singleAnswer))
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
		answer := a.achievementsAnswerOf(p.Username, true, accountState{})
		answer.Guest = true
		web.NoStoreJSON(w, http.StatusOK, answer)

		return
	}

	a.answerAchievements(w, r, p.UserID, p.Username, true)
}

func (a *Accounts) answerAchievements(w http.ResponseWriter, r *http.Request, userID, username string, own bool) {
	state, err := a.accountState(r.Context(), userID)
	if err != nil {
		a.site.Fail(w, r, err)
		return
	}

	web.NoStoreJSON(w, http.StatusOK, a.achievementsAnswerOf(username, own, state))
}

func (a *Accounts) playerAchievements(w http.ResponseWriter, r *http.Request, p *Principal) {
	var userID, username string
	err := a.db.QueryRowContext(r.Context(), "SELECT id, username FROM players WHERE username = ? COLLATE NOCASE",
		r.PathValue("username")).Scan(&userID, &username)
	switch {
	case errors.Is(err, sql.ErrNoRows):
		web.NoStoreJSON(w, http.StatusNotFound, web.ErrorAnswer{Error: "player_not_found"})
	case err != nil:
		a.site.Fail(w, r, fmt.Errorf("read an achievements page's player: %w", err))
	default:
		a.answerAchievements(w, r, userID, username, userID == p.UserID)
	}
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
