package seating

import (
	"encoding/json"
	"errors"
	"net/http"
	"net/url"

	"github.com/MahjongRepository/ronin/backend/lobby/internal/account"
	"github.com/MahjongRepository/ronin/backend/lobby/internal/db"
	"github.com/MahjongRepository/ronin/backend/lobby/internal/gameserver"
	"github.com/MahjongRepository/ronin/backend/lobby/internal/socket"
	"github.com/MahjongRepository/ronin/backend/lobby/internal/web"
)

type roomsAnswer struct {
	Rooms       []roomSummary `json:"rooms"`
	MyRoom      *string       `json:"my_room"`
	LobbyWSURL  string        `json:"lobby_ws_url"`
	Maintenance bool          `json:"maintenance_mode"`
}

type roomConfig struct {
	RoomID        string          `json:"room_id,omitempty"`
	RoomName      string          `json:"room_name"`
	Mode          gameserver.Mode `json:"mode,omitzero"`
	WSURL         string          `json:"ws_url"`
	ChatMaxLength int             `json:"chat_max_length"`
	Table         TableSettings   `json:"table"`
}

type roomGoneAnswer struct {
	Error   string  `json:"error"`
	GameURL *string `json:"game_url"`
}

func roomConfigOf(r *http.Request, opened *room) roomConfig {
	return roomConfig{
		RoomName:      opened.name,
		Mode:          opened.mode,
		WSURL:         web.LobbyWebSocketURL(r, "/ws/rooms/"+url.PathEscape(opened.id)),
		ChatMaxLength: socket.ChatMaxLength,
		Table:         opened.table,
	}
}

func (s *Seating) failMaintenanceRead(w http.ResponseWriter, err error) {
	s.log.Error("read maintenance mode", "error", err)
	web.NoStoreJSON(w, http.StatusInternalServerError, web.ErrorAnswer{Error: internalError})
}

func (s *Seating) refuseInMaintenance(w http.ResponseWriter, r *http.Request) bool {
	maintenance, err := db.MaintenanceMode(r.Context(), s.db)
	switch {
	case err != nil:
		s.failMaintenanceRead(w, err)
		return true
	case maintenance:
		web.NoStoreJSON(w, http.StatusServiceUnavailable, web.ErrorAnswer{Error: maintenanceMode})
		return true
	default:
		return false
	}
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
		LobbyWSURL:  web.LobbyWebSocketURL(r, "/ws/lobby"),
		Maintenance: maintenance,
	}
	s.unlock()

	web.NoStoreJSON(w, http.StatusOK, answer)
}

func (s *Seating) createRoom(w http.ResponseWriter, r *http.Request, _ *account.Principal) {
	raw, ok := web.ReadBody(w, r)
	if !ok {
		return
	}

	var body struct {
		Mode  gameserver.Mode `json:"mode"`
		Table *TableChange    `json:"table"`
	}
	if json.Unmarshal(raw, &body) != nil || (body.Table != nil && (!body.Table.isComplete() || !body.Table.isValid())) {
		web.NoStoreJSON(w, http.StatusBadRequest, web.ErrorAnswer{Error: "invalid_body"})
		return
	}

	if !web.ValidCSRF(r, "") {
		s.site.RejectCSRF(w, r)
		return
	}

	if s.refuseInMaintenance(w, r) {
		return
	}

	table := standardTable
	if body.Table != nil {
		table = body.Table.MergedOnto(table)
	}

	s.mu.Lock()
	created := s.createRoomLocked(roomSettings{mode: body.Mode, table: table}, nil)
	config := roomConfigOf(r, created)
	s.unlock()

	config.RoomID = created.id
	web.NoStoreJSON(w, http.StatusCreated, config)
}

func (s *Seating) findRoomConfig(r *http.Request, roomID string) (roomConfig, bool) {
	s.mu.Lock()
	defer s.unlock()

	opened, ok := s.rooms[roomID]
	if !ok {
		return roomConfig{}, false
	}

	return roomConfigOf(r, opened), true
}

func (s *Seating) roomConfig(w http.ResponseWriter, r *http.Request, p *account.Principal) {
	roomID := r.PathValue("room_id")
	if config, ok := s.findRoomConfig(r, roomID); ok {
		web.NoStoreJSON(w, http.StatusOK, config)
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

	web.NoStoreJSON(w, http.StatusNotFound, answer)
}
