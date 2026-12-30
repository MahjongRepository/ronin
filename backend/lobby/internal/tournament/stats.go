package tournament

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"

	"github.com/MahjongRepository/ronin/backend/internal/database"
	"github.com/MahjongRepository/ronin/backend/internal/playerstats"
	"github.com/MahjongRepository/ronin/backend/lobby/internal/account"
	"github.com/MahjongRepository/ronin/backend/lobby/internal/web"
)

type statsAnswer struct {
	Stats *playerstats.Stats `json:"stats"`
}

func findPlayerStats(ctx context.Context, conn *database.DB, tournamentID, userID string) (*playerstats.Stats, error) {
	var data string
	err := conn.QueryRowContext(ctx, "SELECT data FROM tournament_player_stats WHERE tournament_id = ? AND user_id = ?",
		tournamentID, userID).Scan(&data)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}

	if err != nil {
		return nil, fmt.Errorf("read the stats of %s in tournament %s: %w", userID, tournamentID, err)
	}

	var stats playerstats.Stored
	err = json.Unmarshal([]byte(data), &stats)
	if err != nil {
		return nil, fmt.Errorf("decode the stats of %s in tournament %s: %w", userID, tournamentID, err)
	}

	return new(playerstats.Stats(stats)), nil
}

func (t *Tournaments) ownStats(w http.ResponseWriter, r *http.Request, p *account.Principal) {
	if p.IsGuest {
		web.NoStoreJSON(w, http.StatusForbidden, web.ErrorAnswer{Error: "guest_account"})
		return
	}

	found, err := findTournament(r.Context(), t.db, r.PathValue("tournament_id"))
	switch {
	case err != nil:
		t.fail(w, "read a tournament", err)
		return
	case found == nil:
		web.NoStoreJSON(w, http.StatusNotFound, web.ErrorAnswer{Error: tournamentNotFound})
		return
	}

	stats, err := findPlayerStats(r.Context(), t.db, found.ID, p.UserID)
	if err != nil {
		t.fail(w, "read a player's tournament stats", err)
		return
	}

	web.NoStoreJSON(w, http.StatusOK, statsAnswer{Stats: stats})
}
