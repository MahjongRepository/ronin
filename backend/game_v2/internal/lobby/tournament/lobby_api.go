package tournament

import (
	"encoding/json"
	"net/http"
	"net/url"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/MahjongRepository/ronin/backend/game_v2/internal/lobby/account"
	"github.com/MahjongRepository/ronin/backend/game_v2/internal/lobby/db"
	"github.com/MahjongRepository/ronin/backend/game_v2/internal/lobby/socket"
	"github.com/MahjongRepository/ronin/backend/game_v2/internal/lobby/web"
)

const (
	nameMaxLength            = 80
	tournamentCreationClosed = true
)

type tournamentRow struct {
	ID         string   `json:"id"`
	Name       string   `json:"name"`
	CreatedAt  float64  `json:"created_at"`
	FinishedAt *float64 `json:"finished_at"`
	gameCounts
}

type tournamentsAnswer struct {
	Own           []tournamentRow `json:"own"`
	Others        []tournamentRow `json:"others"`
	CanCreate     bool            `json:"can_create"`
	NameMaxLength int             `json:"name_max_length"`
}

type pageAnswer struct {
	Name          string       `json:"name"`
	FinishedAt    *float64     `json:"finished_at"`
	Played        []playedGame `json:"played"`
	WSURL         string       `json:"ws_url"`
	ChatMaxLength int          `json:"chat_max_length"`
	NameMaxLength int          `json:"name_max_length"`
	IsOwner       bool         `json:"is_owner"`
}

type nameBody struct {
	Name *string `json:"name"`
}

func parseName(raw *string) (string, bool) {
	if raw == nil {
		return "", false
	}

	name := strings.TrimSpace(*raw)
	if name == "" || utf8.RuneCountInString(name) > nameMaxLength {
		return "", false
	}

	return name, !strings.ContainsFunc(name, func(r rune) bool { return unicode.In(r, unicode.Cc, unicode.Cf) })
}

func (t *Tournaments) fail(w http.ResponseWriter, msg string, err error) {
	t.log.Error(msg, "error", err)
	web.NoStoreJSON(w, http.StatusInternalServerError, web.ErrorAnswer{Error: internalError})
}

func (t *Tournaments) listTournaments(w http.ResponseWriter, r *http.Request, p *account.Principal) {
	tournaments, err := listTournaments(r.Context(), t.db)
	if err != nil {
		t.fail(w, "list tournaments", err)
		return
	}

	counts, err := countGames(r.Context(), t.db)
	if err != nil {
		t.fail(w, "count tournament games", err)
		return
	}

	answer := tournamentsAnswer{
		Own: []tournamentRow{}, Others: []tournamentRow{},
		CanCreate: !p.IsGuest && !tournamentCreationClosed, NameMaxLength: nameMaxLength,
	}
	for _, found := range tournaments {
		row := tournamentRow{ID: found.ID, Name: found.Name, CreatedAt: found.CreatedAt, FinishedAt: found.FinishedAt, gameCounts: counts[found.ID]}
		if found.OwnerUserID == p.UserID {
			answer.Own = append(answer.Own, row)
		} else {
			answer.Others = append(answer.Others, row)
		}
	}

	web.NoStoreJSON(w, http.StatusOK, answer)
}

func (t *Tournaments) readCheckedBody(w http.ResponseWriter, r *http.Request) (nameBody, bool) {
	raw, ok := web.ReadBody(w, r)
	if !ok {
		return nameBody{}, false
	}

	var body nameBody
	if json.Unmarshal(raw, &body) != nil {
		web.NoStoreJSON(w, http.StatusBadRequest, web.ErrorAnswer{Error: "invalid_body"})
		return nameBody{}, false
	}

	if !web.ValidCSRF(r, "") {
		t.site.RejectCSRF(w, r)
		return nameBody{}, false
	}

	return body, true
}

func (t *Tournaments) createTournament(w http.ResponseWriter, r *http.Request, p *account.Principal) {
	body, ok := t.readCheckedBody(w, r)
	if !ok {
		return
	}

	switch {
	case p.IsGuest:
		web.NoStoreJSON(w, http.StatusForbidden, web.ErrorAnswer{Error: "guest_account"})
		return
	case tournamentCreationClosed:
		web.NoStoreJSON(w, http.StatusForbidden, web.ErrorAnswer{Error: "tournament_creation_closed"})
		return
	}

	name, valid := parseName(body.Name)
	if !valid {
		web.NoStoreJSON(w, http.StatusBadRequest, web.ErrorAnswer{Error: "invalid_name"})
		return
	}

	id, err := Create(r.Context(), t.db, p.UserID, name)
	if err != nil {
		t.fail(w, "create a tournament", err)
		return
	}

	web.NoStoreJSON(w, http.StatusCreated, map[string]string{"tournament_id": id})
}

func (t *Tournaments) tournamentPage(w http.ResponseWriter, r *http.Request, p *account.Principal) {
	found, err := findTournament(r.Context(), t.db, r.PathValue("tournament_id"))
	switch {
	case err != nil:
		t.fail(w, "read a tournament", err)
		return
	case found == nil:
		web.NoStoreJSON(w, http.StatusNotFound, web.ErrorAnswer{Error: tournamentNotFound})
		return
	}

	answer := pageAnswer{
		Name:          found.Name,
		FinishedAt:    found.FinishedAt,
		WSURL:         web.LobbyWebSocketURL(r, "/ws/tournaments/"+url.PathEscape(found.ID)),
		ChatMaxLength: socket.ChatMaxLength,
		NameMaxLength: nameMaxLength,
		IsOwner:       found.OwnerUserID == p.UserID,
	}
	if found.FinishedAt != nil {
		games, listErr := listGames(r.Context(), t.db, found.ID)
		if listErr != nil {
			t.fail(w, "list a tournament's games", listErr)
			return
		}

		answer.Played = playedGames(games)
	}

	web.NoStoreJSON(w, http.StatusOK, answer)
}

func (t *Tournaments) ownedTournament(w http.ResponseWriter, r *http.Request, p *account.Principal) (*tournament, bool) {
	found, err := findTournament(r.Context(), t.db, r.PathValue("tournament_id"))
	switch {
	case err != nil:
		t.fail(w, "read a tournament", err)
		return nil, false
	case found == nil || found.OwnerUserID != p.UserID:
		web.NoStoreJSON(w, http.StatusNotFound, web.ErrorAnswer{Error: tournamentNotFound})
		return nil, false
	}

	return found, true
}

func (t *Tournaments) renameTournament(w http.ResponseWriter, r *http.Request, p *account.Principal) {
	body, ok := t.readCheckedBody(w, r)
	if !ok {
		return
	}

	found, ok := t.ownedTournament(w, r, p)
	if !ok {
		return
	}

	name, valid := parseName(body.Name)
	if !valid {
		web.NoStoreJSON(w, http.StatusBadRequest, web.ErrorAnswer{Error: "invalid_name"})
		return
	}

	if err := renameTournament(r.Context(), t.db, found.ID, name); err != nil {
		t.fail(w, "rename a tournament", err)
		return
	}

	web.NoStoreJSON(w, http.StatusOK, map[string]string{"name": name})
}

func (t *Tournaments) finishTournament(w http.ResponseWriter, r *http.Request, p *account.Principal) {
	if _, ok := t.readCheckedBody(w, r); !ok {
		return
	}

	found, ok := t.ownedTournament(w, r, p)
	if !ok {
		return
	}

	finishedAt := epochSeconds(time.Now())
	finished, err := finishTournament(r.Context(), t.db, found.ID, finishedAt)
	switch {
	case err != nil:
		t.fail(w, "finish a tournament", err)
		return
	case !finished:
		web.NoStoreJSON(w, http.StatusConflict, web.ErrorAnswer{Error: tournamentFinished})
		return
	}

	t.closeTournament(found.ID, tournamentFinished)
	t.log.Info("tournament finished", "tournament_id", found.ID)
	web.NoStoreJSON(w, http.StatusOK, map[string]float64{"finished_at": finishedAt})
}

func (t *Tournaments) deleteTournament(w http.ResponseWriter, r *http.Request, p *account.Principal) {
	if _, ok := t.readCheckedBody(w, r); !ok {
		return
	}

	found, ok := t.ownedTournament(w, r, p)
	if !ok {
		return
	}

	if err := deleteTournament(r.Context(), t.db, found.ID); err != nil {
		t.fail(w, "delete a tournament", err)
		return
	}

	t.closeTournament(found.ID, tournamentDeleted)
	t.untrackTournament(found.ID)
	t.log.Info("tournament deleted", "tournament_id", found.ID)
	web.NoStoreJSON(w, http.StatusOK, struct{}{})
}

func (t *Tournaments) tournamentPageOf(r *http.Request) (string, bool) {
	gameID := r.PathValue("game_id")
	tournamentID, err := findGameTournamentID(r.Context(), t.db, gameID)
	if err != nil {
		t.log.Error("find the tournament of a game", "game_id", gameID, "error", err)
	}

	if tournamentID == "" {
		return "", false
	}

	return "/tournaments/" + url.PathEscape(tournamentID), true
}

func (t *Tournaments) exitGame(w http.ResponseWriter, r *http.Request, _ *account.Principal) {
	page, ok := t.tournamentPageOf(r)
	if !ok {
		page = "/"
	}

	http.Redirect(w, r, page, http.StatusSeeOther)
}

func (t *Tournaments) continueGame(w http.ResponseWriter, r *http.Request, p *account.Principal) {
	if page, ok := t.tournamentPageOf(r); ok {
		http.Redirect(w, r, page, http.StatusSeeOther)
		return
	}

	maintenance, err := db.MaintenanceMode(r.Context(), t.db)
	if err != nil {
		t.log.Error("read maintenance mode", "error", err)
	}

	if err != nil || maintenance {
		http.Redirect(w, r, "/", http.StatusSeeOther)
		return
	}

	roomID, ok := t.seating.FollowRoom(r.PathValue("game_id"), p.UserID)
	if !ok {
		http.Redirect(w, r, "/", http.StatusSeeOther)
		return
	}

	http.Redirect(w, r, "/rooms/"+url.PathEscape(roomID), http.StatusSeeOther)
}
