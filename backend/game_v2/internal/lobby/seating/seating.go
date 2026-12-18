// Package seating owns who sits where in the lobby: occupancy and its admission attempts, the bot
// standby pool, and the one game start path with its ticket minting.
package seating

import (
	"context"
	"database/sql"
	"log/slog"
	"sync"

	"github.com/coder/websocket"

	"github.com/MahjongRepository/ronin/backend/game_v2/internal/lobby/account"
	"github.com/MahjongRepository/ronin/backend/game_v2/internal/lobby/gameserver"
	"github.com/MahjongRepository/ronin/backend/game_v2/internal/lobby/socket"
)

const (
	alreadyInGame           = "already_in_game"
	matchStarting           = "match_starting"
	replacedByNewConnection = "replaced_by_new_connection"

	statusRefused websocket.StatusCode = 4000
	statusNormal                       = websocket.StatusNormalClosure
)

type Config struct {
	GameServerWSURL string
	GameClientURL   string
}

// Seating is the lobby's seating state behind one mutex, never held across I/O. Safe for concurrent
// use.
type Seating struct {
	db         *sql.DB
	gameServer *gameserver.Client
	sockets    *socket.Server
	cfg        Config
	log        *slog.Logger

	mu         sync.Mutex
	admissions map[string]map[*admission]struct{}
	idle       []idleBot
	claimed    map[string]struct{}
}

func New(conn *sql.DB, gameServer *gameserver.Client, sockets *socket.Server, cfg Config, logger *slog.Logger) *Seating {
	return &Seating{
		db:         conn,
		gameServer: gameServer,
		sockets:    sockets,
		cfg:        cfg,
		log:        logger,
		admissions: map[string]map[*admission]struct{}{},
		claimed:    map[string]struct{}{},
	}
}

func (s *Seating) Register(router *account.Router) {
	router.Socket("GET /ws/bots/standby", s.standby)
}

type errorMessage struct {
	Type    string `json:"type"`
	Message string `json:"message"`
}

func refuse(c *socket.Conn, reason string) {
	c.SendJSON(errorMessage{Type: "error", Message: reason})
	c.Close(statusRefused, reason)
}

type gameStarting struct {
	Type string `json:"type"`
	gameserver.Handoff
}

func handOff(c *socket.Conn, handoff gameserver.Handoff) {
	c.SendJSON(gameStarting{Type: "game_starting", Handoff: handoff})
	c.Close(statusNormal, "")
}

// handBackLiveGame sends a user refused as already_in_game the game they play, with its live ticket, and
// reports whether it could; on false the caller refuses the join as before.
func (s *Seating) handBackLiveGame(ctx context.Context, c *socket.Conn) bool {
	seat, err := s.gameServer.SeatOf(ctx, c.Principal.UserID)
	if err != nil {
		s.log.Info("no live game to hand back", "username", c.Principal.Username, "error", err)
		return false
	}

	handOff(c, seat.Handoff(s.cfg.GameServerWSURL, s.cfg.GameClientURL))
	s.log.Info("live game handed back", "username", c.Principal.Username, "game_id", seat.GameID)
	return true
}
