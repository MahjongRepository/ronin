// Package seating owns who sits where in the lobby: occupancy and its admission attempts, the bot
// standby pool, rooms and their follow rooms, the lobby feed, and the one game start path.
package seating

import (
	"context"
	"log/slog"
	"sync"
	"time"

	"github.com/coder/websocket"

	"github.com/MahjongRepository/ronin/backend/internal/database"
	"github.com/MahjongRepository/ronin/backend/lobby/internal/account"
	"github.com/MahjongRepository/ronin/backend/lobby/internal/gameserver"
	"github.com/MahjongRepository/ronin/backend/lobby/internal/socket"
	"github.com/MahjongRepository/ronin/backend/lobby/internal/web"
)

const (
	alreadyInGame = "already_in_game"
	matchStarting = "match_starting"

	statusNormal = websocket.StatusNormalClosure
)

const defaultPlayingGamesPollInterval = 5 * time.Second

type Config struct {
	GameServerWSURL          string
	GameClientURL            string
	PlayingGamesPollInterval time.Duration
	RankedWait               time.Duration
}

// Seating is the lobby's seating state behind one mutex, never held across I/O. Safe for concurrent
// use.
type Seating struct {
	db         *database.DB
	gameServer *gameserver.Client
	sockets    *socket.Server
	site       *web.Site
	cfg        Config
	log        *slog.Logger

	roomsChanged chan struct{}
	pollGames    chan struct{}

	mu           sync.Mutex
	pendingLogs  []func()
	admissions   map[string]map[*admission]struct{}
	idle         []idleBot
	claimed      map[string]struct{}
	rooms        map[string]*room
	roomGames    map[string]*roomGame
	feedWatchers map[*socket.Conn]*feedWatcher
	rankedQueues map[string]*rankedQueue
	games        *gamesSnapshot
	gamesFailing bool

	serverBots      []BotLevel
	serverBotsKnown bool

	rankedStarts sync.WaitGroup
}

func New(
	conn *database.DB, gameServer *gameserver.Client, sockets *socket.Server, site *web.Site, cfg Config, logger *slog.Logger,
) *Seating {
	if cfg.PlayingGamesPollInterval <= 0 {
		cfg.PlayingGamesPollInterval = defaultPlayingGamesPollInterval
	}

	if cfg.RankedWait <= 0 {
		cfg.RankedWait = defaultRankedWait
	}

	return &Seating{
		db:           conn,
		gameServer:   gameServer,
		sockets:      sockets,
		site:         site,
		cfg:          cfg,
		log:          logger,
		roomsChanged: make(chan struct{}, 1),
		pollGames:    make(chan struct{}, 1),
		admissions:   map[string]map[*admission]struct{}{},
		claimed:      map[string]struct{}{},
		rooms:        map[string]*room{},
		roomGames:    map[string]*roomGame{},
		feedWatchers: map[*socket.Conn]*feedWatcher{},
		rankedQueues: newRankedQueues(),
		serverBots:   []BotLevel{},
	}
}

func (s *Seating) Register(router *account.Router) {
	router.Socket("GET /ws/bots/standby", s.standby)
	router.Socket("GET /ws/rooms/{room_id}", s.roomSocket)
	router.Socket("GET /ws/ranked/{game_type}", s.rankedSocket)
	router.Socket("GET /ws/lobby", s.lobbyFeed)
	router.ProtectedJSON("GET /api/lobby/rooms", s.listRooms)
	router.ProtectedJSON("POST /api/lobby/rooms", s.createRoom)
	router.ProtectedJSON("GET /api/lobby/rooms/{room_id}", s.roomConfig)
	router.ProtectedJSON("POST /api/lobby/bot-games", s.createBotGame)
}

func (s *Seating) Loops() []func(context.Context) {
	return []func(context.Context){s.reapRooms, s.pushRoomsOnChange, s.pollPlayingGames, s.finishRankedStartsBeforeTheDatabaseCloses}
}

type errorMessage struct {
	Type    string `json:"type"`
	Message string `json:"message"`
	RoomID  string `json:"room_id,omitempty"`
}

func (s *Seating) logAfterUnlock(log func(string, ...any), msg string, args ...any) {
	s.pendingLogs = append(s.pendingLogs, func() { log(msg, args...) })
}

func (s *Seating) unlock() {
	logs := s.pendingLogs
	s.pendingLogs = nil
	s.mu.Unlock()
	for _, write := range logs {
		write()
	}
}

func wake(signal chan struct{}) {
	select {
	case signal <- struct{}{}:
	default:
	}
}

func refuse(c *socket.Conn, reason string) {
	refuseJoin(c, reason, "")
}

func refuseJoin(c *socket.Conn, reason, seatedRoomID string) {
	c.SendJSON(errorMessage{Type: "error", Message: reason, RoomID: seatedRoomID})
	c.Close(socket.StatusRefused, reason)
}

type gameStarting struct {
	Type string `json:"type"`
	gameserver.Handoff
}

func handOff(c *socket.Conn, handoff gameserver.Handoff) {
	c.SendJSON(gameStarting{Type: "game_starting", Handoff: handoff})
	c.Close(statusNormal, "")
}

// HandOffSeat sends c the game_starting of the user's live seat and closes it, as a start would.
func (s *Seating) HandOffSeat(c *socket.Conn, seat gameserver.Seat) {
	s.sockets.TakePlace(c.Principal.UserID, c.PageID)
	handOff(c, seat.Handoff(s.cfg.GameServerWSURL, s.cfg.GameClientURL))
}

func (s *Seating) liveHandoff(ctx context.Context, p *account.Principal) (gameserver.Handoff, bool) {
	seat, err := s.gameServer.SeatOf(ctx, p.UserID)
	if err != nil {
		s.log.Info("no live game to hand back", "username", p.Username, "error", err)
		return gameserver.Handoff{}, false
	}

	s.log.Info("live game handed back", "username", p.Username, "game_id", seat.GameID)
	return seat.Handoff(s.cfg.GameServerWSURL, s.cfg.GameClientURL), true
}

// handBackLiveGame sends a user refused as already_in_game the game they play, with its live ticket, and
// reports whether it could; on false the caller refuses the join as before.
func (s *Seating) handBackLiveGame(ctx context.Context, c *socket.Conn) bool {
	handoff, ok := s.liveHandoff(ctx, c.Principal)
	if ok {
		s.sockets.TakePlace(c.Principal.UserID, c.PageID)
		handOff(c, handoff)
	}

	return ok
}
