package games

import (
	"errors"
	"net/http"
	"strconv"

	"github.com/MahjongRepository/ronin/backend/game_v2/internal/lobby/account"
	"github.com/MahjongRepository/ronin/backend/game_v2/internal/lobby/gameserver"
	"github.com/MahjongRepository/ronin/backend/game_v2/internal/lobby/web"
)

func (g *Games) replayPage(w http.ResponseWriter, r *http.Request, p *account.Principal) {
	if p == nil || r.URL.Query().Has("seat") {
		g.site.PlayPage(w, r)
		return
	}

	game, err := playedGameByID(r.Context(), g.db, r.PathValue("game_id"))
	if err != nil {
		g.fail(w, r, err)
		return
	}

	seat := seatOf(game, p.UserID)
	if seat == nil {
		g.site.PlayPage(w, r)
		return
	}

	query := "seat=" + strconv.Itoa(*seat)
	if r.URL.RawQuery != "" {
		query = r.URL.RawQuery + "&" + query
	}

	w.Header().Set("Cache-Control", web.NoStore)
	http.Redirect(w, r, r.URL.EscapedPath()+"?"+query, http.StatusFound)
}

func seatOf(game *playedGame, userID string) *int {
	if game == nil {
		return nil
	}

	for _, s := range game.Standings {
		if s.UserID == userID {
			return &s.Seat
		}
	}

	return nil
}

type handoff struct {
	GameID        string `json:"game_id"`
	WSURL         string `json:"ws_url"`
	GameTicket    string `json:"game_ticket"`
	SeatVersion   int    `json:"seat_version"`
	GameClientURL string `json:"game_client_url"`
}

func (g *Games) handoffOf(seat gameserver.Seat) handoff {
	return handoff{
		GameID:        seat.GameID,
		WSURL:         g.cfg.GameServerWSURL + "/ws/" + seat.GameID,
		GameTicket:    seat.GameTicket,
		SeatVersion:   seat.SeatVersion,
		GameClientURL: g.cfg.GameClientURL,
	}
}

func (g *Games) gameSession(w http.ResponseWriter, r *http.Request, p *account.Principal) {
	seat, err := g.gameServer.SeatOf(r.Context(), p.UserID)
	switch {
	case errors.Is(err, gameserver.ErrNotFound):
		noStoreJSON(w, http.StatusNotFound, errorAnswer{Error: "not_playing"})
	case err != nil:
		g.logger.Warn("game handoff lookup failed", "username", p.Username, "error", err)
		noStoreJSON(w, http.StatusServiceUnavailable, errorAnswer{Error: "game_lookup_failed"})
	default:
		noStoreJSON(w, http.StatusOK, g.handoffOf(seat))
	}
}
