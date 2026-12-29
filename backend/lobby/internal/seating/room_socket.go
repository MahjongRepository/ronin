package seating

import (
	"context"
	"encoding/json"
	"errors"
	"maps"
	"net/http"
	"time"

	"github.com/coder/websocket"

	"github.com/MahjongRepository/ronin/backend/lobby/internal/account"
	"github.com/MahjongRepository/ronin/backend/lobby/internal/db"
	"github.com/MahjongRepository/ronin/backend/lobby/internal/gameserver"
	"github.com/MahjongRepository/ronin/backend/lobby/internal/socket"
)

const (
	maintenanceMode = "maintenance_mode"
	seatsChanged    = "seats_changed"
	botsUnavailable = "bots_unavailable"
)

type botPicks map[BotLevel]int

func (p botPicks) botCount() int {
	count := 0
	for _, ofLevel := range p {
		count += ofLevel
	}

	return count
}

func (p botPicks) fills(seats int) bool {
	for level, count := range p {
		if !isBotLevel(level) || count < 0 || count > seats {
			return false
		}
	}

	return p.botCount() == seats
}

type roomRequest struct {
	Type       string       `json:"type"`
	Ready      *bool        `json:"ready"`
	Text       *string      `json:"text"`
	PlayerName *string      `json:"player_name"`
	Table      *TableChange `json:"table"`
	Seat       *int         `json:"seat"`
	Bot        *BotLevel    `json:"bot"`
}

func (req roomRequest) namesASeat() bool {
	return req.Seat != nil && *req.Seat >= 0
}

func parseRoomRequest(data []byte, receiveErr error) (roomRequest, string) {
	if problem := socket.FrameProblem(data, receiveErr); problem != "" {
		return roomRequest{}, problem
	}

	var req roomRequest
	if json.Unmarshal(data, &req) != nil || !req.isValid() {
		return roomRequest{}, socket.InvalidMessage
	}

	return req, ""
}

func (req roomRequest) isValid() bool {
	switch req.Type {
	case "set_ready":
		return req.Ready != nil
	case "chat":
		return req.Text != nil && socket.IsChatText(*req.Text)
	case "kick_player":
		return req.PlayerName != nil && *req.PlayerName != ""
	case "change_settings":
		return req.Table != nil && req.Table.IsApplicable()
	case "pick_bot":
		return req.namesASeat() && req.Bot != nil && isBotLevel(*req.Bot)
	case "remove_bot":
		return req.namesASeat()
	case "leave_room", "start_game", "start_test_play":
		return true
	default:
		return false
	}
}

func isLeave(status websocket.StatusCode) bool {
	return status == websocket.StatusNormalClosure || status == websocket.StatusGoingAway || status == socket.StatusRevoked
}

func sendError(c *socket.Conn, reason string) {
	c.SendJSON(errorMessage{Type: "error", Message: reason})
}

func (s *Seating) roomSocket(w http.ResponseWriter, r *http.Request, p *account.Principal) {
	roomID := r.PathValue("room_id")
	s.sockets.Serve(w, r, p, func(c *socket.Conn) {
		if !s.joinRoom(r.Context(), c, roomID) {
			return
		}

		leaving := s.serveRoomRequests(r.Context(), c, roomID)
		s.endRoomConnection(c, roomID, leaving)
	})
}

func (s *Seating) joinRoom(ctx context.Context, c *socket.Conn, roomID string) bool {
	var seatedRoomID string
	userID := c.Principal.UserID
	refusal := s.admit(ctx, userID, func() string {
		if s.sockets.IsLeftBehind(c) {
			return socket.ReplacedByNewConnection
		}

		r, refusal := s.admitToRoomLocked(roomID, userID)
		if refusal == alreadyInRoom {
			seatedRoomID = s.userRoomLocked(userID).id
		}

		if refusal != "" {
			return refusal
		}

		if c.Principal.IsBot && !r.mode.SeatsBotMembers() {
			return roomFull
		}

		return s.seatLocked(r, c)
	})
	if refusal == alreadyInGame && s.sockets.IsLeftBehind(c) {
		refusal = socket.ReplacedByNewConnection
	}

	switch {
	case refusal == "":
		return true
	case refusal == alreadyInGame && s.handBackLiveGame(ctx, c):
		return false
	}

	s.log.Info("room join refused", "room_id", roomID, "username", c.Principal.Username, "reason", refusal)
	refuseJoin(c, refusal, seatedRoomID)
	return false
}

func (s *Seating) seatLocked(r *room, c *socket.Conn) string {
	userID := c.Principal.UserID
	if m := r.memberOfUser(userID); m != nil {
		s.sockets.TakePlace(userID, c.PageID)
		displaced := m.conn
		m.conn, m.disconnectedAt = c, time.Time{}
		c.SendJSON(s.joinedLocked(r, c))
		refuse(displaced, socket.ReplacedByNewConnection)
		s.logAfterUnlock(s.log.Info, "room seat taken over by a new connection", "room_id", r.id, "username", c.Principal.Username)
		s.broadcastLocked(r, s.roomStateLocked(r, "player_ready_changed", nil), c)
		return ""
	}

	seat := r.seatForNewcomer()
	if seat < 0 {
		return roomFull
	}

	if r.isEmpty() {
		wake(s.pollGames)
	}

	s.sockets.TakePlace(userID, c.PageID)
	r.seat(seat, c)
	if r.holdIsMet() {
		s.endHoldLocked(r)
	}

	s.roomsChangedLocked()
	s.releaseHeldSeatLocked(userID)
	c.SendJSON(s.joinedLocked(r, c))
	s.logAfterUnlock(s.log.Info, "player joined room", "room_id", r.id, "username", c.Principal.Username)
	s.broadcastLocked(r, s.roomStateLocked(r, "player_joined", map[string]any{"player_name": c.Principal.Username}), c)
	return ""
}

func (s *Seating) joinedLocked(r *room, c *socket.Conn) map[string]any {
	return s.roomStateLocked(r, "room_joined", map[string]any{
		"room_id":     r.id,
		"player_name": c.Principal.Username,
		"is_owner":    r.host().conn == c,
	})
}

func (s *Seating) roomStateLocked(r *room, messageType string, fields map[string]any) map[string]any {
	message := map[string]any{
		"type":           messageType,
		"can_start":      r.canStart(),
		"players":        r.seatInfos(),
		"bots_available": s.idleCountsLocked(r.mode),
		"server_bots":    s.serverBots,
		"settings":       map[string]any{"table": r.table},
	}
	if r.mode != gameserver.FourPlayer {
		message["mode"] = r.mode
	}

	maps.Copy(message, fields)
	return message
}

func (s *Seating) broadcastLocked(r *room, message any, except *socket.Conn) {
	data, err := json.Marshal(message)
	if err != nil {
		s.logAfterUnlock(s.log.Error, "encode a room message", "room_id", r.id, "error", err)
		return
	}

	for _, m := range r.members() {
		if m.conn != except {
			m.conn.Send(data)
		}
	}
}

func (s *Seating) serveRoomRequests(ctx context.Context, c *socket.Conn, roomID string) (leaving bool) {
	bucket := socket.NewRateLimit()
	for {
		data, err := c.Receive()
		if errors.Is(err, socket.ErrGone) {
			return isLeave(c.EndStatus())
		}

		if !bucket.Allow(time.Now()) {
			sendError(c, socket.RateLimited)
			continue
		}

		req, problem := parseRoomRequest(data, err)
		if problem != "" {
			sendError(c, problem)
			continue
		}

		switch req.Type {
		case "set_ready":
			s.setReady(c, roomID, *req.Ready)
		case "chat":
			s.chat(c, roomID, *req.Text)
		case "kick_player":
			s.kick(c, roomID, *req.PlayerName)
		case "change_settings":
			s.changeSettings(c, roomID, *req.Table)
		case "pick_bot":
			s.setSeatBot(c, roomID, *req.Seat, *req.Bot)
		case "remove_bot":
			s.setSeatBot(c, roomID, *req.Seat, unpickedSeat)
		case "leave_room":
			c.Close(statusNormal, "")
			return true
		case "start_game":
			if s.startRoomGame(ctx, c, roomID, false) {
				return true
			}
		case "start_test_play":
			if s.startRoomGame(ctx, c, roomID, true) {
				return true
			}
		}
	}
}

func (s *Seating) setReady(c *socket.Conn, roomID string, ready bool) {
	s.mu.Lock()
	defer s.unlock()

	r, ok := s.rooms[roomID]
	var m *member
	if ok {
		m = r.memberOf(c)
	}

	switch {
	case !ok:
		sendError(c, notInRoom)
	case r.transitioning:
		sendError(c, roomTransition)
	case m == nil:
		sendError(c, notInRoom)
	case m == r.host():
		sendError(c, ownerCannotReady)
	default:
		m.ready = ready
		s.logAfterUnlock(s.log.Info, "player ready changed", "room_id", roomID, "username", c.Principal.Username, "ready", ready)
		s.broadcastLocked(r, s.roomStateLocked(r, "player_ready_changed", nil), nil)
	}
}

type chatMessage struct {
	Type       string `json:"type"`
	PlayerName string `json:"player_name"`
	Text       string `json:"text"`
}

func (s *Seating) chat(c *socket.Conn, roomID, text string) {
	s.mu.Lock()
	defer s.unlock()

	if r, ok := s.rooms[roomID]; ok && r.memberOf(c) != nil {
		s.broadcastLocked(r, chatMessage{Type: "chat", PlayerName: c.Principal.Username, Text: text}, nil)
	}
}

func (s *Seating) kick(c *socket.Conn, roomID, username string) {
	s.mu.Lock()
	defer s.unlock()

	r, ok := s.rooms[roomID]
	switch {
	case !ok || r.memberOf(c) == nil:
		sendError(c, notInRoom)
		return
	case r.transitioning:
		sendError(c, roomTransition)
		return
	case r.host().conn != c:
		sendError(c, notOwner)
		return
	}

	target := r.memberNamed(username)
	if target == nil || target.conn == c {
		sendError(c, invalidKick)
		return
	}

	r.kicked[target.conn.Principal.UserID] = struct{}{}
	r.vacate(target)
	s.roomsChangedLocked()
	refuse(target.conn, kickedFromRoom)
	s.logAfterUnlock(s.log.Info, "player kicked from room", "room_id", roomID, "username", username, "owner", c.Principal.Username)
	s.broadcastLocked(r, s.roomStateLocked(r, "player_kicked", map[string]any{"player_name": username}), nil)
}

func (s *Seating) changeSettings(c *socket.Conn, roomID string, change TableChange) {
	s.mu.Lock()
	defer s.unlock()

	r, ok := s.rooms[roomID]
	switch {
	case !ok || r.memberOf(c) == nil:
		sendError(c, notInRoom)
		return
	case r.transitioning:
		sendError(c, roomTransition)
		return
	case r.host().conn != c:
		sendError(c, notOwner)
		return
	}

	table := change.MergedOnto(r.table)
	if table == r.table {
		return
	}

	r.table = table
	for _, m := range r.members() {
		m.ready = false
	}

	s.roomsChangedLocked()
	s.logAfterUnlock(s.log.Info, "room settings changed", "room_id", roomID, "owner", c.Principal.Username, "table", table)
	s.broadcastLocked(r, s.roomStateLocked(r, "settings_changed", nil), nil)
}

func (s *Seating) setSeatBot(c *socket.Conn, roomID string, seat int, bot BotLevel) {
	s.mu.Lock()
	defer s.unlock()

	r, ok := s.rooms[roomID]
	switch {
	case !ok || r.memberOf(c) == nil:
		sendError(c, notInRoom)
		return
	case r.transitioning:
		sendError(c, roomTransition)
		return
	case r.host().conn != c:
		sendError(c, notOwner)
		return
	}

	if seat >= len(r.seats) {
		sendError(c, socket.InvalidMessage)
		return
	}

	if r.seats[seat] != nil || r.bots[seat] == bot {
		return
	}

	r.bots[seat] = bot
	s.broadcastLocked(r, s.roomStateLocked(r, "bots_changed", nil), nil)
}

func (s *Seating) startRoomGame(ctx context.Context, c *socket.Conn, roomID string, testPlay bool) bool {
	maintenance, err := db.MaintenanceMode(ctx, s.db)
	switch {
	case err != nil:
		s.log.Error("read maintenance mode", "error", err)
		sendError(c, internalError)
		return false
	case maintenance:
		sendError(c, maintenanceMode)
		return false
	}

	start, ok := s.markStarting(c, roomID, testPlay)
	if !ok {
		return false
	}

	r, settings := start.room, start.settings
	started, err := s.StartGame(ctx, start.players, StartOptions{
		Mode: r.mode, Bots: start.bots.server, TestPlay: testPlay, Table: &settings.table, standby: start.bots.standby,
	})
	standby := connsOf(start.bots.standby)
	s.ReleaseBots(standby)

	s.mu.Lock()
	defer s.unlock()

	if err != nil {
		s.reopenLocked(r, startFailureReason(err))
		return false
	}

	s.rememberGameLocked(started.ID, r, settings)
	s.removeRoomLocked(r)
	s.logAfterUnlock(s.log.Info, "room handed to its game", "room_id", r.id, "game_id", started.ID, "standby_bots", socket.Usernames(standby))
	return true
}

type roomStart struct {
	room     *room
	settings roomSettings
	players  []*socket.Conn
	bots     pickedBots
}

func (s *Seating) markStarting(c *socket.Conn, roomID string, testPlay bool) (roomStart, bool) {
	s.mu.Lock()
	defer s.unlock()

	r, ok := s.rooms[roomID]
	switch {
	case !ok || r.memberOf(c) == nil:
		sendError(c, notInRoom)
		return roomStart{}, false
	case r.transitioning:
		sendError(c, roomTransition)
		return roomStart{}, false
	case r.host().conn != c:
		sendError(c, notOwner)
		return roomStart{}, false
	case testPlay && len(r.members()) > 1:
		sendError(c, seatsChanged)
		return roomStart{}, false
	case !r.canStart():
		sendError(c, notAllReady)
		return roomStart{}, false
	}

	r.transitioning = true
	s.roomsChangedLocked()
	picks, everySeatPicked := r.pickedBots()
	if !everySeatPicked && !testPlay {
		s.reopenLocked(r, seatsChanged)
		return roomStart{}, false
	}

	var bots pickedBots
	if !testPlay {
		var enough bool
		bots, enough = s.claimPicksLocked(r.mode, picks)
		if !enough {
			s.reopenLocked(r, botsUnavailable)
			return roomStart{}, false
		}
	}

	var players []*socket.Conn
	for _, m := range r.members() {
		players = append(players, m.conn)
	}

	return roomStart{
		room:     r,
		settings: roomSettings{mode: r.mode, picks: picks, table: r.table},
		players:  players,
		bots:     bots,
	}, true
}

func (s *Seating) reopenLocked(r *room, reason string) {
	r.transitioning = false
	for _, m := range r.members() {
		if m.departed {
			r.vacate(m)
		} else {
			m.ready = false
		}
	}

	if r.isEmpty() {
		s.removeRoomLocked(r)
	}

	s.roomsChangedLocked()
	s.broadcastLocked(r, s.roomStateLocked(r, "player_ready_changed", nil), nil)
	s.broadcastLocked(r, errorMessage{Type: "error", Message: reason}, nil)
}

func (s *Seating) endRoomConnection(c *socket.Conn, roomID string, leaving bool) {
	s.mu.Lock()
	defer s.unlock()

	r, ok := s.rooms[roomID]
	if !ok {
		return
	}

	m := r.memberOf(c)
	switch {
	case m == nil:
		return
	case !leaving:
		m.disconnectedAt = time.Now()
		s.logAfterUnlock(s.log.Info, "room seat held for reconnect", "room_id", roomID, "username", c.Principal.Username, "close_code", c.EndStatus())
		return
	}

	wasHost := r.host() == m
	s.leaveLocked(r, m)
	s.logAfterUnlock(s.log.Info, "player left room", "room_id", roomID, "username", c.Principal.Username, "close_code", c.EndStatus())
	s.announceDepartureLocked(r, c.Principal.Username, wasHost)
}
