// Package tournament serves tournaments: their rows, the lobby's JSON, the owner's external API, the
// page and events sockets, the game-end poller and the routes a game's end screen leaves by.
package tournament

import (
	"context"
	"database/sql"
	"log/slog"
	"net/http"
	"sync"
	"time"

	"github.com/coder/websocket"

	"github.com/MahjongRepository/ronin/backend/game_v2/internal/lobby/account"
	"github.com/MahjongRepository/ronin/backend/game_v2/internal/lobby/gameserver"
	"github.com/MahjongRepository/ronin/backend/game_v2/internal/lobby/seating"
	"github.com/MahjongRepository/ronin/backend/game_v2/internal/lobby/socket"
	"github.com/MahjongRepository/ronin/backend/game_v2/internal/lobby/web"
)

const (
	tournamentNotFound      = "tournament_not_found"
	tournamentFinished      = "tournament_finished"
	tournamentDeleted       = "tournament_deleted"
	replacedByNewConnection = "replaced_by_new_connection"
	internalError           = "internal_error"

	statusRefused websocket.StatusCode = 4000

	defaultPollInterval = 3 * time.Second
)

// Tournaments holds each page's online players and chat, the owners' events sockets and the polled games
// behind one mutex, never held across I/O or a seating call. Safe for concurrent use.
type Tournaments struct {
	db           *sql.DB
	gameServer   *gameserver.Client
	seating      *seating.Seating
	sockets      *socket.Server
	site         *web.Site
	pollInterval time.Duration
	log          *slog.Logger

	mu          sync.Mutex
	online      map[string][]*socket.Conn
	subscribers map[string]map[*socket.Conn]struct{}
	history     map[string][]chatMessage
	tracked     map[string]game
}

type Deps struct {
	DB           *sql.DB
	GameServer   *gameserver.Client
	Seating      *seating.Seating
	Sockets      *socket.Server
	Site         *web.Site
	PollInterval time.Duration
}

// New loads the tournament games left unfinished, so the poller watches them from its first pass.
func New(ctx context.Context, deps Deps, logger *slog.Logger) (*Tournaments, error) {
	unfinished, err := listUnfinishedGames(ctx, deps.DB)
	if err != nil {
		return nil, err
	}

	if deps.PollInterval <= 0 {
		deps.PollInterval = defaultPollInterval
	}

	t := &Tournaments{
		db:           deps.DB,
		gameServer:   deps.GameServer,
		seating:      deps.Seating,
		sockets:      deps.Sockets,
		site:         deps.Site,
		pollInterval: deps.PollInterval,
		log:          logger,
		online:       map[string][]*socket.Conn{},
		subscribers:  map[string]map[*socket.Conn]struct{}{},
		history:      map[string][]chatMessage{},
		tracked:      map[string]game{},
	}
	for _, g := range unfinished {
		t.tracked[g.GameID] = g
	}

	return t, nil
}

func (t *Tournaments) Register(router *account.Router) {
	router.ProtectedJSON("GET /api/lobby/tournaments", t.listTournaments)
	router.ProtectedJSON("POST /api/lobby/tournaments", t.createTournament)
	router.ProtectedJSON("GET /api/lobby/tournaments/{tournament_id}", t.tournamentPage)
	router.ProtectedJSON("POST /api/lobby/tournaments/{tournament_id}/rename", t.renameTournament)
	router.ProtectedJSON("POST /api/lobby/tournaments/{tournament_id}/finish", t.finishTournament)
	router.ProtectedJSON("POST /api/lobby/tournaments/{tournament_id}/delete", t.deleteTournament)
	router.APIKeyJSON("GET /api/tournaments/{tournament_id}", t.snapshot)
	router.APIKeyJSON("POST /api/tournaments/{tournament_id}/games", t.startGames)
	router.Socket("GET /ws/tournaments/{tournament_id}", t.pageSocket)
	router.Socket("GET /ws/tournaments/{tournament_id}/events", t.eventsSocket)
	router.ProtectedHTML("GET /games/{game_id}/exit", t.exitGame)
	router.ProtectedHTML("GET /games/{game_id}/continue", t.continueGame)
}

// Loops are the background loops app.Run starts: the game-end poller.
func (t *Tournaments) Loops() []func(context.Context) {
	return []func(context.Context){t.pollGameEnds}
}

func noStoreJSON(w http.ResponseWriter, status int, body any) {
	w.Header().Set("Cache-Control", web.NoStore)
	web.JSON(w, status, body)
}

type errorAnswer struct {
	Error string `json:"error"`
}

type errorMessage struct {
	Type    string `json:"type"`
	Message string `json:"message"`
}

func refuse(c *socket.Conn, reason string) {
	c.SendJSON(errorMessage{Type: "error", Message: reason})
	c.Close(statusRefused, reason)
}

func epochSeconds(t time.Time) float64 {
	return float64(t.UnixMicro()) / 1e6
}
