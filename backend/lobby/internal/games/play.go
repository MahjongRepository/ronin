package games

import (
	"errors"
	"net/http"
	"strconv"

	"github.com/MahjongRepository/ronin/backend/lobby/internal/account"
	"github.com/MahjongRepository/ronin/backend/lobby/internal/gameserver"
	"github.com/MahjongRepository/ronin/backend/lobby/internal/web"
)

func (g *Games) replayPage(w http.ResponseWriter, r *http.Request, p *account.Principal) {
	if p == nil || r.URL.Query().Has("seat") {
		g.site.PlayPage(w, r)
		return
	}

	game, err := playedGameByID(r.Context(), g.db, r.PathValue("game_id"))
	if err != nil {
		g.site.Fail(w, r, err)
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

func (g *Games) gameSession(w http.ResponseWriter, r *http.Request, p *account.Principal) {
	seat, err := g.gameServer.SeatOf(r.Context(), p.UserID)
	switch {
	case errors.Is(err, gameserver.ErrNotFound):
		web.NoStoreJSON(w, http.StatusNotFound, web.ErrorAnswer{Error: "not_playing"})
	case err != nil:
		if g.warnUnlessClientGone(r, "game handoff lookup failed", "username", p.Username, "error", err) {
			web.NoStoreJSON(w, http.StatusServiceUnavailable, web.ErrorAnswer{Error: "game_lookup_failed"})
		}
	default:
		g.cfg.OnSeatHandedOut(p.UserID)
		web.NoStoreJSON(w, http.StatusOK, seat.Handoff(g.cfg.GameServerWSURL, g.cfg.GameClientURL))
	}
}
