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

func (a *Accounts) saveLearnProgress(ctx context.Context, userID string, posted []string) (state accountState, err error) {
	err = db.Write(ctx, a.db, func(tx *sql.Tx) error {
		var txErr error
		state, txErr = scanAccountState(tx.StmtContext(ctx, a.readAccountState).QueryRowContext(ctx, userID))
		if txErr != nil {
			return txErr
		}

		knownLessons := []string{
			achievements.LessonHowToWin,
			achievements.LessonYaku,
			achievements.LessonRiichi,
			achievements.LessonCalls,
			achievements.LessonFuriten,
			achievements.LessonScoring,
			achievements.LessonDefense,
		}
		completed := slices.DeleteFunc(knownLessons, func(lesson string) bool {
			return !slices.Contains(state.Learning.Lessons, lesson) && !slices.Contains(posted, lesson)
		})
		state.Learning = achievements.Learning{Visited: true, Lessons: completed}

		stored, txErr := json.Marshal(completed)
		if txErr != nil {
			return txErr
		}

		_, txErr = tx.ExecContext(ctx, "INSERT INTO achievement_marks (user_id, learn_completed) VALUES (?, ?) "+
			"ON CONFLICT (user_id) DO UPDATE SET learn_completed = excluded.learn_completed", userID, string(stored))
		if txErr != nil {
			return txErr
		}

		return a.dateNewMarks(ctx, tx, userID, &state)
	})
	if err != nil {
		return state, fmt.Errorf("save learn progress: %w", err)
	}

	return state, nil
}

type learnProgressAnswer struct {
	Completed          []string `json:"completed"`
	HasNewAchievements bool     `json:"has_new_achievements"`
}

func (a *Accounts) learnProgress(w http.ResponseWriter, r *http.Request, p *Principal) {
	body, account, ok := a.accountForSetting(w, r, p)
	if !ok {
		return
	}

	posted, ok := body.stringList("completed")
	if !ok {
		web.NoStoreJSON(w, http.StatusBadRequest, web.ErrorAnswer{Error: "invalid_body"})
		return
	}

	state, err := a.saveLearnProgress(r.Context(), account.UserID, posted)
	if err != nil {
		a.site.Fail(w, r, err)
		return
	}

	web.NoStoreJSON(w, http.StatusOK, learnProgressAnswer{
		Completed: state.Learning.Lessons, HasNewAchievements: state.hasNewAchievements(),
	})
}
