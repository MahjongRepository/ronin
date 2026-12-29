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

		finished := slices.DeleteFunc(achievements.BasicsLessons(), func(lesson string) bool {
			return !slices.Contains(state.FinishedLessons, lesson) && !slices.Contains(posted, lesson)
		})
		if slices.Equal(finished, state.FinishedLessons) {
			return nil
		}

		state.FinishedLessons = finished

		stored, txErr := json.Marshal(finished)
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
		Completed: state.FinishedLessons, HasNewAchievements: state.hasNewAchievements(),
	})
}
