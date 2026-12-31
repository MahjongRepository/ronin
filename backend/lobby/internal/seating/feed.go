package seating

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"slices"
	"time"

	"github.com/MahjongRepository/ronin/backend/lobby/internal/account"
	"github.com/MahjongRepository/ronin/backend/lobby/internal/db"
	"github.com/MahjongRepository/ronin/backend/lobby/internal/gameserver"
	"github.com/MahjongRepository/ronin/backend/lobby/internal/socket"
)

type feedWatcher struct {
	lastRooms []byte
}

type roomsMessage struct {
	Type   string        `json:"type"`
	Rooms  []roomSummary `json:"rooms"`
	MyRoom *string       `json:"my_room"`
}

type idleBotCounts struct {
	FourPlayer map[BotLevel]int `json:"bots_available"`
	Sanma      map[BotLevel]int `json:"sanma_bots_available"`
}

type gamesSnapshot struct {
	games          []gameserver.PlayingGame
	playingUserIDs []string
	bots           idleBotCounts
	encoded        [2][]byte
}

type gamesMessage struct {
	idleBotCounts

	Type        string                   `json:"type"`
	Games       []gameserver.PlayingGame `json:"games"`
	ServerBots  []BotLevel               `json:"server_bots"`
	Playing     bool                     `json:"playing"`
	Maintenance bool                     `json:"maintenance_mode"`
}

type onlineMessage struct {
	Type  string `json:"type"`
	Count int    `json:"count"`
}

func (g *gamesSnapshot) payload(userID string) []byte {
	if slices.Contains(g.playingUserIDs, userID) {
		return g.encoded[1]
	}

	return g.encoded[0]
}

func (s *Seating) lobbyFeed(w http.ResponseWriter, r *http.Request, p *account.Principal) {
	s.sockets.Serve(w, r, p, func(c *socket.Conn) {
		s.watch(c)
		discardUntilGone(c)
		s.unwatch(c)
	})
}

func (s *Seating) watch(c *socket.Conn) {
	s.mu.Lock()
	defer s.unlock()

	watcher := &feedWatcher{}
	s.feedWatchers[c] = watcher
	s.sendRoomsLocked(c, watcher, s.listedRoomsLocked(), map[string][]byte{})
	c.SendJSON(s.rankedWaitingLocked())
	if s.games != nil {
		c.Send(s.games.payload(c.Principal.UserID))
	}
	if s.online > 0 {
		c.SendJSON(onlineMessage{Type: "online", Count: s.online})
	}

	wake(s.pollGames)
}

func (s *Seating) unwatch(c *socket.Conn) {
	s.mu.Lock()
	defer s.unlock()

	delete(s.feedWatchers, c)
	if len(s.feedWatchers) == 0 {
		s.games = nil
		s.online = 0
	}
}

func (s *Seating) roomsChangedLocked() {
	if len(s.feedWatchers) > 0 {
		wake(s.roomsChanged)
	}
}

func (s *Seating) pushRoomsOnChange(ctx context.Context) {
	for {
		select {
		case <-ctx.Done():
			return
		case <-s.roomsChanged:
			s.pushRooms()
		}
	}
}

func (s *Seating) pushRooms() {
	s.mu.Lock()
	defer s.unlock()

	rooms := s.listedRoomsLocked()
	byRoom := map[string][]byte{}
	for c, watcher := range s.feedWatchers {
		s.sendRoomsLocked(c, watcher, rooms, byRoom)
	}
}

func (s *Seating) sendRoomsLocked(c *socket.Conn, watcher *feedWatcher, rooms []roomSummary, byRoom map[string][]byte) {
	myRoom := s.userRoomIDLocked(c.Principal.UserID)
	key := ""
	if myRoom != nil {
		key = *myRoom
	}

	payload, ok := byRoom[key]
	if !ok {
		encoded, err := json.Marshal(roomsMessage{Type: "rooms", Rooms: rooms, MyRoom: myRoom})
		if err != nil {
			s.logAfterUnlock(s.log.Error, "encode the rooms feed", "error", err)
			return
		}

		payload, byRoom[key] = encoded, encoded
	}

	if bytes.Equal(payload, watcher.lastRooms) {
		return
	}

	watcher.lastRooms = payload
	c.Send(payload)
}

func (s *Seating) needsGames() bool {
	s.mu.Lock()
	defer s.unlock()

	if len(s.feedWatchers) > 0 {
		return true
	}

	for _, r := range s.rooms {
		if !r.isEmpty() {
			return true
		}
	}

	for _, q := range s.rankedQueues {
		if len(q.waiters) > 0 {
			return true
		}
	}

	return false
}

func (s *Seating) pollPlayingGames(ctx context.Context) {
	timer := time.NewTimer(s.cfg.PlayingGamesPollInterval)
	defer timer.Stop()

	for {
		select {
		case <-ctx.Done():
			return
		case <-s.pollGames:
		case <-timer.C:
		}

		if s.needsGames() {
			s.pollGamesOnce(ctx)
		}

		timer.Reset(s.cfg.PlayingGamesPollInterval)
	}
}

func (s *Seating) pollGamesOnce(ctx context.Context) {
	maintenance, err := db.MaintenanceMode(ctx, s.db)
	if err != nil {
		s.log.Error("read maintenance mode for the games feed", "error", err)
		return
	}

	games, err := s.gameServer.PlayingGames(ctx)
	if err == nil {
		s.countOnline(ctx, games.PlayingUserIDs)
	}

	s.mu.Lock()
	defer s.unlock()

	if err != nil {
		if !s.gamesFailing {
			s.logAfterUnlock(s.log.Warn, "playing games lookup failed, keeping the last list", "error", err)
		}

		s.gamesFailing = true
		if s.games != nil {
			s.publishGamesLocked(s.games.games, s.games.playingUserIDs, s.games.bots, maintenance)
		}

		return
	}

	if s.gamesFailing {
		s.logAfterUnlock(s.log.Info, "playing games lookup recovered")
	}

	s.gamesFailing = false
	s.setServerBotsLocked(games.BotLevels)
	bots := idleBotCounts{
		FourPlayer: s.idleCountsLocked(gameserver.FourPlayer),
		Sanma:      s.idleCountsLocked(gameserver.Sanma),
	}
	s.publishGamesLocked(games.Games, games.PlayingUserIDs, bots, maintenance)
}

func (s *Seating) countOnline(ctx context.Context, playingUserIDs []string) {
	playing, err := s.withoutBots(ctx, playingUserIDs)
	if err != nil {
		s.log.Error("count who is online", "error", err)
		return
	}

	people := map[string]struct{}{}
	for _, userID := range slices.Concat(playing, s.sockets.ConnectedPeople()) {
		people[userID] = struct{}{}
	}

	s.mu.Lock()
	defer s.unlock()

	if len(s.feedWatchers) == 0 || len(people) == s.online {
		return
	}

	s.online = len(people)
	for c := range s.feedWatchers {
		c.SendJSON(onlineMessage{Type: "online", Count: s.online})
	}
}

func (s *Seating) withoutBots(ctx context.Context, userIDs []string) ([]string, error) {
	encoded, err := json.Marshal(userIDs)
	if err != nil {
		return nil, fmt.Errorf("encode the playing users: %w", err)
	}

	rows, err := s.db.QueryContext(ctx, "SELECT value FROM json_each(?) WHERE NOT EXISTS "+
		"(SELECT 1 FROM players WHERE id = value AND account_type = 'bot')", string(encoded))
	if err != nil {
		return nil, fmt.Errorf("read which players are bots: %w", err)
	}
	defer func() { _ = rows.Close() }()

	var people []string
	for rows.Next() {
		var userID string
		if err := rows.Scan(&userID); err != nil {
			return nil, fmt.Errorf("read a playing person: %w", err)
		}

		people = append(people, userID)
	}

	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("read the playing people: %w", err)
	}

	return people, nil
}

func (s *Seating) publishGamesLocked(
	games []gameserver.PlayingGame, playingUserIDs []string, bots idleBotCounts, maintenance bool,
) {
	if len(s.feedWatchers) == 0 {
		return
	}

	snapshot := &gamesSnapshot{games: games, playingUserIDs: playingUserIDs, bots: bots}
	for i, playing := range [...]bool{false, true} {
		encoded, err := json.Marshal(gamesMessage{
			idleBotCounts: bots, Type: "games", Games: games, ServerBots: s.serverBots, Playing: playing,
			Maintenance: maintenance,
		})
		if err != nil {
			s.logAfterUnlock(s.log.Error, "encode the games feed", "error", err)
			return
		}

		snapshot.encoded[i] = encoded
	}

	if s.games != nil && bytes.Equal(s.games.encoded[0], snapshot.encoded[0]) &&
		slices.Equal(s.games.playingUserIDs, playingUserIDs) {
		return
	}

	s.games = snapshot
	for c := range s.feedWatchers {
		c.Send(snapshot.payload(c.Principal.UserID))
	}
}
