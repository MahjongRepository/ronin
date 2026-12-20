package seating

import (
	"context"
	"maps"
	"math/rand/v2"
	"slices"
	"strconv"
	"time"
	"uuid"

	"github.com/coder/websocket"

	"github.com/MahjongRepository/ronin/backend/lobby/internal/gameserver"
	"github.com/MahjongRepository/ronin/backend/lobby/internal/socket"
)

const (
	tsumogiriBotName = "ai-tsumogiri-"

	unclaimedRoomTTL   = 300 * time.Second
	joinedRoomTTL      = 3600 * time.Second
	heldSeatGrace      = 300 * time.Second
	roomReaperInterval = 30 * time.Second
	followRoomHold     = 30 * time.Second
	roomGameTTL        = 24 * time.Hour

	alreadyInRoom    = "already_in_room"
	alreadyInStandby = "already_in_standby"
	kickedFromRoom   = "kicked_from_room"
	roomNotFound     = "room_not_found"
	roomFull         = "room_full"
	roomTransition   = "room_transitioning"
	roomExpired      = "room_expired"
	notInRoom        = "not_in_room"
	notOwner         = "not_owner"
	notAllReady      = "not_all_ready"
	ownerCannotReady = "owner_cannot_ready"
	invalidKick      = "invalid_kick_target"

	statusRoomExpired websocket.StatusCode = 4002
)

var (
	roomNameAdjectives = [...]string{
		"Amber", "Autumn", "Azure", "Bright", "Copper", "Crimson", "Golden", "Hidden", "Indigo", "Ivory", "Jade",
		"Lucky", "Misty", "Moonlit", "Quiet", "Scarlet", "Shining", "Silent", "Silver", "Spring", "Starry",
		"Summer", "Sunny", "Winter",
	}
	roomNameNouns = [...]string{
		"Bonsai", "Daruma", "Dojo", "Fuji", "Haiku", "Izakaya", "Kappa", "Kimono", "Kitsune", "Koi", "Kotatsu",
		"Matsuri", "Mochi", "Onsen", "Origami", "Ryokan", "Sakura", "Shiba", "Taiko", "Tanuki", "Tatami", "Tengu",
		"Torii", "Yuzu",
	}
)

type seatBot string

const (
	unpickedSeat seatBot = ""
	tsumogiriBot seatBot = "tsumogiri"
	mediumBot            = seatBot(BotMedium)
	hardBot              = seatBot(BotHard)
)

func (b seatBot) isKnown() bool {
	return b == tsumogiriBot || b.standsBy()
}

func (b seatBot) standsBy() bool {
	return b == mediumBot || b == hardBot
}

type roomSettings struct {
	mode  gameserver.Mode
	picks botPicks
	table tableSettings
}

type member struct {
	conn           *socket.Conn
	arrival        int
	ready          bool
	departed       bool
	disconnectedAt time.Time
}

func (m *member) isHeld() bool {
	return !m.disconnectedAt.IsZero()
}

// room is a pre-game table of its mode's fixed seats, a nil seat being a bot; its owner is the earliest
// arrival still seated. A held follow room (holdFor) stays off the lobby's list.
type room struct {
	id            string
	name          string
	mode          gameserver.Mode
	transitioning bool
	createdAt     time.Time
	seats         []*member
	bots          []seatBot
	kicked        map[string]struct{}
	table         tableSettings
	holdFor       map[string]struct{}
	holdTimer     *time.Timer
	arrivals      int
}

type roomGame struct {
	humans       map[string]struct{}
	settings     roomSettings
	followRoomID string
	createdAt    time.Time
}

func (r *room) members() []*member {
	var seated []*member
	for _, m := range r.seats {
		if m != nil {
			seated = append(seated, m)
		}
	}

	slices.SortFunc(seated, func(a, b *member) int { return a.arrival - b.arrival })
	return seated
}

func (r *room) host() *member {
	seated := r.members()
	if len(seated) == 0 {
		return nil
	}

	return seated[0]
}

func (r *room) numAIPlayers() int {
	open := 0
	for _, m := range r.seats {
		if m == nil {
			open++
		}
	}

	return open
}

func (r *room) isEmpty() bool {
	return r.numAIPlayers() == len(r.seats)
}

func (r *room) canStart() bool {
	seated := r.members()
	if len(seated) == 0 {
		return false
	}

	for _, m := range seated[1:] {
		if !m.ready {
			return false
		}
	}

	return true
}

func (r *room) memberOf(c *socket.Conn) *member {
	for _, m := range r.seats {
		if m != nil && m.conn == c {
			return m
		}
	}

	return nil
}

func (r *room) memberOfUser(userID string) *member {
	for _, m := range r.seats {
		if m != nil && m.conn.Principal.UserID == userID {
			return m
		}
	}

	return nil
}

func (r *room) memberNamed(username string) *member {
	for _, m := range r.seats {
		if m != nil && m.conn.Principal.Username == username {
			return m
		}
	}

	return nil
}

func (r *room) seatForNewcomer() int {
	openSeat := -1
	for i, m := range r.seats {
		switch {
		case m != nil:
		case r.bots[i] == unpickedSeat:
			return i
		case openSeat < 0:
			openSeat = i
		}
	}

	return openSeat
}

func (r *room) pickBotsFromLastSeat(picks botPicks) {
	var bots []seatBot
	bots = append(bots, slices.Repeat([]seatBot{mediumBot}, picks.Bots[BotMedium])...)
	bots = append(bots, slices.Repeat([]seatBot{hardBot}, picks.Bots[BotHard])...)
	bots = append(bots, slices.Repeat([]seatBot{tsumogiriBot}, picks.Tsumogiri)...)
	copy(r.bots[len(r.bots)-len(bots):], bots)
}

func (r *room) pickedBots() (botPicks, bool) {
	picks := botPicks{Bots: map[BotLevel]int{}}
	for i, m := range r.seats {
		if m != nil {
			continue
		}

		switch bot := r.bots[i]; bot {
		case unpickedSeat:
			return botPicks{}, false
		case tsumogiriBot:
			picks.Tsumogiri++
		case mediumBot, hardBot:
			picks.Bots[BotLevel(bot)]++
		}
	}

	return picks, true
}

func (r *room) hasSeatFor(userID string) bool {
	return r.memberOfUser(userID) != nil || r.seatForNewcomer() >= 0
}

func (r *room) seat(i int, c *socket.Conn) {
	r.seats[i] = &member{conn: c, arrival: r.arrivals}
	r.bots[i] = unpickedSeat
	r.arrivals++
}

func (r *room) vacate(m *member) {
	for i, seated := range r.seats {
		if seated == m {
			r.seats[i] = nil
		}
	}
}

func (r *room) isListed() bool {
	return !r.transitioning && len(r.holdFor) == 0
}

func (r *room) holdIsMet() bool {
	if len(r.holdFor) == 0 {
		return false
	}

	for userID := range r.holdFor {
		if r.memberOfUser(userID) == nil {
			return false
		}
	}

	return true
}

type seatInfo struct {
	Name    string  `json:"name"`
	Ready   bool    `json:"ready"`
	IsBot   bool    `json:"is_bot"`
	Bot     seatBot `json:"bot,omitempty"`
	IsOwner bool    `json:"is_owner"`
}

func (r *room) seatInfos() []seatInfo {
	host := r.host()
	infos := make([]seatInfo, len(r.seats))
	for i, m := range r.seats {
		if m == nil {
			infos[i] = seatInfo{Name: tsumogiriBotName + strconv.Itoa(i+1), Ready: true, IsBot: true, Bot: r.bots[i]}
			continue
		}

		isOwner := m == host
		infos[i] = seatInfo{Name: m.conn.Principal.Username, Ready: isOwner || m.ready, IsOwner: isOwner}
	}

	return infos
}

func pickRoomName(taken map[string]struct{}) string {
	var free []string
	for _, adjective := range roomNameAdjectives {
		for _, noun := range roomNameNouns {
			name := adjective + " " + noun
			if _, held := taken[name]; !held {
				free = append(free, name)
			}
		}
	}

	if len(free) == 0 {
		return roomNameAdjectives[rand.IntN(len(roomNameAdjectives))] + " " + roomNameNouns[rand.IntN(len(roomNameNouns))]
	}

	return free[rand.IntN(len(free))]
}

type roomSummary struct {
	ID      string          `json:"room_id"`
	Name    string          `json:"name"`
	Mode    gameserver.Mode `json:"mode,omitzero"`
	Count   int             `json:"player_count"`
	AICount int             `json:"num_ai_players"`
	Players []listedSeat    `json:"players"`
	Table   tableSettings   `json:"table"`
}

type listedSeat struct {
	Name  string `json:"name"`
	IsBot bool   `json:"is_bot"`
}

func (s *Seating) createRoomLocked(settings roomSettings, holdFor map[string]struct{}) *room {
	taken := map[string]struct{}{}
	for _, r := range s.rooms {
		taken[r.name] = struct{}{}
	}

	r := &room{
		id:        uuid.New().String(),
		name:      pickRoomName(taken),
		mode:      settings.mode,
		createdAt: time.Now(),
		seats:     make([]*member, settings.mode.SeatCount()),
		bots:      make([]seatBot, settings.mode.SeatCount()),
		kicked:    map[string]struct{}{},
		table:     settings.table,
		holdFor:   holdFor,
	}
	r.pickBotsFromLastSeat(settings.picks)
	s.rooms[r.id] = r
	s.logAfterUnlock(s.log.Info, "room created", "room_id", r.id, "room_name", r.name)
	s.roomsChangedLocked()
	return r
}

func (s *Seating) listedRoomsLocked() []roomSummary {
	rooms := []roomSummary{}
	for _, r := range s.rooms {
		if !r.isListed() {
			continue
		}

		seats := make([]listedSeat, 0, len(r.seats))
		for _, info := range r.seatInfos() {
			seats = append(seats, listedSeat{Name: info.Name, IsBot: info.IsBot})
		}

		ai := r.numAIPlayers()
		rooms = append(rooms, roomSummary{
			ID: r.id, Name: r.name, Mode: r.mode, Count: len(r.seats) - ai, AICount: ai, Players: seats, Table: r.table,
		})
	}

	slices.SortFunc(rooms, func(a, b roomSummary) int { return s.rooms[a.ID].createdAt.Compare(s.rooms[b.ID].createdAt) })
	return rooms
}

func (s *Seating) userRoomLocked(userID string) *room {
	for _, r := range s.rooms {
		if r.memberOfUser(userID) != nil {
			return r
		}
	}

	return nil
}

func (s *Seating) userRoomIDLocked(userID string) *string {
	if r := s.userRoomLocked(userID); r != nil {
		return &r.id
	}

	return nil
}

func (s *Seating) heldSeatLocked(userID string) (*room, *member) {
	for _, r := range s.rooms {
		if m := r.memberOfUser(userID); m != nil && m.isHeld() && !r.transitioning {
			return r, m
		}
	}

	return nil, nil
}

func (s *Seating) releaseHeldSeatLocked(userID string) {
	if r, m := s.heldSeatLocked(userID); r != nil {
		s.releaseSeatLocked(r, m)
	}
}

func (s *Seating) releaseSeatLocked(r *room, m *member) {
	wasHost := r.host() == m
	s.leaveLocked(r, m)
	s.logAfterUnlock(s.log.Info, "held room seat released", "room_id", r.id, "username", m.conn.Principal.Username)
	s.announceDepartureLocked(r, m.conn.Principal.Username, wasHost)
}

func (s *Seating) leaveLocked(r *room, m *member) {
	if r.transitioning {
		m.departed = true
		return
	}

	r.vacate(m)
	if r.isEmpty() {
		s.removeRoomLocked(r)
		return
	}

	s.roomsChangedLocked()
}

func (s *Seating) removeRoomLocked(r *room) {
	if s.rooms[r.id] != r {
		return
	}

	delete(s.rooms, r.id)
	if r.holdTimer != nil {
		r.holdTimer.Stop()
	}

	s.roomsChangedLocked()
}

func (s *Seating) announceDepartureLocked(r *room, username string, wasHost bool) {
	if r.transitioning {
		return
	}

	if host := r.host(); wasHost && host != nil {
		host.conn.SendJSON(s.roomStateLocked(r, "owner_changed", map[string]any{"is_owner": true}))
	}

	s.broadcastLocked(r, s.roomStateLocked(r, "player_left", map[string]any{"player_name": username}), nil)
}

func (s *Seating) wasHandedToGameLocked(userID string) bool {
	for a := range s.admissions[userID] {
		if a.handedToGame {
			return true
		}
	}

	return false
}

// roomConflictLocked answers why the user cannot take a seat in roomID, or "": a seat held in another
// room for a lost connection is no conflict, since a join elsewhere releases it.
func (s *Seating) roomConflictLocked(userID, roomID string) string {
	if s.wasHandedToGameLocked(userID) {
		return alreadyInGame
	}

	if seated := s.userRoomLocked(userID); seated != nil && seated.id != roomID {
		if held, _ := s.heldSeatLocked(userID); held == nil {
			return alreadyInRoom
		}
	}

	if _, claimed := s.claimed[userID]; claimed {
		return matchStarting
	}

	if s.isStandingByLocked(userID) {
		return alreadyInStandby
	}

	return ""
}

func (s *Seating) admitToRoomLocked(roomID, userID string) (*room, string) {
	if conflict := s.roomConflictLocked(userID, roomID); conflict != "" {
		return nil, conflict
	}

	r, ok := s.rooms[roomID]
	switch {
	case !ok:
		return nil, roomNotFound
	case hasKey(r.kicked, userID):
		return nil, kickedFromRoom
	case r.transitioning:
		return nil, roomTransition
	}

	return r, ""
}

func hasKey(set map[string]struct{}, key string) bool {
	_, ok := set[key]
	return ok
}

func (s *Seating) rememberGameLocked(gameID string, r *room, settings roomSettings) {
	humans := map[string]struct{}{}
	for _, m := range r.members() {
		humans[m.conn.Principal.UserID] = struct{}{}
	}

	s.roomGames[gameID] = &roomGame{humans: humans, settings: settings, createdAt: time.Now()}
}

// FollowRoom answers the room a remembered room game's human continues in, opening it on the first call
// and holding it off the lobby's list for the game's humans for a while; false sends the user to the lobby.
func (s *Seating) FollowRoom(gameID, userID string) (string, bool) {
	s.mu.Lock()
	defer s.unlock()

	game, ok := s.roomGames[gameID]
	if !ok || !hasKey(game.humans, userID) {
		return "", false
	}

	if game.followRoomID != "" {
		r, refusal := s.admitToRoomLocked(game.followRoomID, userID)
		if refusal != "" || !r.hasSeatFor(userID) {
			return "", false
		}

		return r.id, true
	}

	if s.roomConflictLocked(userID, "") != "" {
		return "", false
	}

	r := s.createRoomLocked(game.settings, maps.Clone(game.humans))
	game.followRoomID = r.id
	roomID := r.id
	r.holdTimer = time.AfterFunc(followRoomHold, func() { s.endHold(roomID) })
	s.logAfterUnlock(s.log.Info, "follow room opened", "room_id", r.id, "game_id", gameID)
	return r.id, true
}

func (s *Seating) endHold(roomID string) {
	s.mu.Lock()
	defer s.unlock()

	if r, ok := s.rooms[roomID]; ok {
		s.endHoldLocked(r)
	}
}

func (s *Seating) endHoldLocked(r *room) {
	if r.holdTimer != nil {
		r.holdTimer.Stop()
		r.holdTimer = nil
	}

	if len(r.holdFor) == 0 {
		return
	}

	r.holdFor = nil
	s.roomsChangedLocked()
}

// reapRooms runs until ctx is done, every 30 s closing expired rooms, releasing held seats past their
// grace and forgetting remembered games past their day.
func (s *Seating) reapRooms(ctx context.Context) {
	ticker := time.NewTicker(roomReaperInterval)
	defer ticker.Stop()

	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			s.reap(time.Now())
		}
	}
}

func (s *Seating) reap(now time.Time) {
	s.mu.Lock()
	defer s.unlock()

	maps.DeleteFunc(s.roomGames, func(_ string, g *roomGame) bool { return now.Sub(g.createdAt) > roomGameTTL })
	for _, r := range s.rooms {
		age := now.Sub(r.createdAt)
		switch {
		case r.isEmpty():
			if age > unclaimedRoomTTL {
				s.removeRoomLocked(r)
				s.logAfterUnlock(s.log.Info, "unclaimed room expired", "room_id", r.id)
			}
		case r.transitioning:
		case age > joinedRoomTTL:
			s.removeRoomLocked(r)
			s.logAfterUnlock(s.log.Info, "room expired", "room_id", r.id)
			s.broadcastLocked(r, errorMessage{Type: "error", Message: roomExpired}, nil)
			for _, m := range r.members() {
				m.conn.Close(statusRoomExpired, roomExpired)
			}
		default:
			for _, m := range r.members() {
				if m.isHeld() && now.Sub(m.disconnectedAt) > heldSeatGrace {
					s.releaseSeatLocked(r, m)
				}
			}
		}
	}
}
