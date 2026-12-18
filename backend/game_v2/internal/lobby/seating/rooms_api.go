package seating

import (
	"encoding/json"
	"errors"
	"net/http"
	"net/url"

	"github.com/MahjongRepository/ronin/backend/game_v2/internal/lobby/account"
	"github.com/MahjongRepository/ronin/backend/game_v2/internal/lobby/db"
	"github.com/MahjongRepository/ronin/backend/game_v2/internal/lobby/gameserver"
	"github.com/MahjongRepository/ronin/backend/game_v2/internal/lobby/web"
)

type errorAnswer struct {
	Error string `json:"error"`
}

type roomsAnswer struct {
	Rooms       []roomSummary `json:"rooms"`
	MyRoom      *string       `json:"my_room"`
	LobbyWSURL  string        `json:"lobby_ws_url"`
	Maintenance bool          `json:"maintenance_mode"`
}

type roomConfig struct {
	RoomID        string `json:"room_id,omitempty"`
	RoomName      string `json:"room_name"`
	WSURL         string `json:"ws_url"`
	ChatMaxLength int    `json:"chat_max_length"`
}

type roomGoneAnswer struct {
	Error   string  `json:"error"`
	GameURL *string `json:"game_url"`
}

func noStoreJSON(w http.ResponseWriter, status int, body any) {
	w.Header().Set("Cache-Control", web.NoStore)
	web.JSON(w, status, body)
}

func lobbyWebSocketURL(r *http.Request, path string) string {
	scheme := "ws"
	if web.RequestScheme(r) == "https" {
		scheme = "wss"
	}

	return scheme + "://" + r.Host + path
}

func roomConfigOf(r *http.Request, roomID, name string) roomConfig {
	return roomConfig{
		RoomName:      name,
		WSURL:         lobbyWebSocketURL(r, "/ws/rooms/"+url.PathEscape(roomID)),
		ChatMaxLength: chatMaxLength,
	}
}

func (s *Seating) failMaintenanceRead(w http.ResponseWriter, err error) {
	s.log.Error("read maintenance mode", "error", err)
	noStoreJSON(w, http.StatusInternalServerError, errorAnswer{Error: internalError})
}

func (s *Seating) listRooms(w http.ResponseWriter, r *http.Request, p *account.Principal) {
	maintenance, err := db.MaintenanceMode(r.Context(), s.db)
	if err != nil {
		s.failMaintenanceRead(w, err)
		return
	}

	s.mu.Lock()
	answer := roomsAnswer{
		Rooms:       s.listedRoomsLocked(),
		MyRoom:      s.userRoomIDLocked(p.UserID),
		LobbyWSURL:  lobbyWebSocketURL(r, "/ws/lobby"),
		Maintenance: maintenance,
	}
	s.unlock()

	noStoreJSON(w, http.StatusOK, answer)
}

func (s *Seating) createRoom(w http.ResponseWriter, r *http.Request, _ *account.Principal) {
	raw, ok := web.ReadBody(w, r)
	if !ok {
		return
	}

	var body struct {
		Listed *bool `json:"listed"`
	}
	if json.Unmarshal(raw, &body) != nil {
		noStoreJSON(w, http.StatusBadRequest, errorAnswer{Error: "invalid_body"})
		return
	}

	if !web.ValidCSRF(r, "") {
		s.site.RejectCSRF(w, r)
		return
	}

	maintenance, err := db.MaintenanceMode(r.Context(), s.db)
	switch {
	case err != nil:
		s.failMaintenanceRead(w, err)
		return
	case maintenance:
		noStoreJSON(w, http.StatusServiceUnavailable, errorAnswer{Error: maintenanceMode})
		return
	}

	roomID, name := s.CreateRoom(body.Listed == nil || *body.Listed)
	config := roomConfigOf(r, roomID, name)
	config.RoomID = roomID
	noStoreJSON(w, http.StatusCreated, config)
}

func (s *Seating) roomConfig(w http.ResponseWriter, r *http.Request, p *account.Principal) {
	roomID := r.PathValue("room_id")
	if name, ok := s.roomName(roomID); ok {
		noStoreJSON(w, http.StatusOK, roomConfigOf(r, roomID, name))
		return
	}

	answer := roomGoneAnswer{Error: roomNotFound}
	seat, err := s.gameServer.SeatOf(r.Context(), p.UserID)
	switch {
	case err == nil:
		gameURL := s.cfg.GameClientURL + "/" + url.PathEscape(seat.GameID)
		answer.GameURL = &gameURL
	case !errors.Is(err, gameserver.ErrNotFound):
		s.log.Warn("game handoff lookup failed", "username", p.Username, "error", err)
	}

	noStoreJSON(w, http.StatusNotFound, answer)
}
