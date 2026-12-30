// Package tournament serves tournaments: their rows, the lobby's JSON, the owner's external API, the
// page and events sockets, the game-end poller and the route a game's end screen continues by.
package tournament

import (
	"context"
	"log/slog"
	"sync"
	"time"

	"github.com/MahjongRepository/ronin/backend/internal/database"
	"github.com/MahjongRepository/ronin/backend/lobby/internal/account"
	"github.com/MahjongRepository/ronin/backend/lobby/internal/gameserver"
	"github.com/MahjongRepository/ronin/backend/lobby/internal/seating"
	"github.com/MahjongRepository/ronin/backend/lobby/internal/socket"
	"github.com/MahjongRepository/ronin/backend/lobby/internal/web"
)

const (
	tournamentNotFound = "tournament_not_found"
	tournamentFinished = "tournament_finished"
	tournamentDeleted  = "tournament_deleted"
	internalError      = "internal_error"
	chatOwnerOnly      = "chat_owner_only"

	defaultPollInterval = 3 * time.Second
)

// Tournaments holds each page's online players and chat, the owners' events sockets and the polled games
// behind one mutex, never held across I/O or a seating call. Safe for concurrent use.
type Tournaments struct {
	db           *database.DB
	gameServer   *gameserver.Client
	seating      *seating.Seating
	sockets      *socket.Server
	site         *web.Site
	pollInterval time.Duration
	log          *slog.Logger

	mu          sync.Mutex
	online      map[string][]*socket.Conn
	newestPages map[string]map[string]string
	subscribers map[string]map[*socket.Conn]struct{}
	history     map[string][]chatEntry
	tracked     map[string]game
}

type Deps struct {
	DB           *database.DB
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
		newestPages:  map[string]map[string]string{},
		subscribers:  map[string]map[*socket.Conn]struct{}{},
		history:      map[string][]chatEntry{},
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
	router.ProtectedJSON("GET /api/lobby/tournaments/{tournament_id}/results", t.results)
	router.ProtectedJSON("GET /api/lobby/tournaments/{tournament_id}/stats", t.ownStats)
	router.ProtectedJSON("POST /api/lobby/tournaments/{tournament_id}/settings", t.changeTournamentSettings)
	router.ProtectedJSON("POST /api/lobby/tournaments/{tournament_id}/games", t.startRound)
	router.ProtectedJSON("POST /api/lobby/tournaments/{tournament_id}/finish", t.finishTournament)
	router.ProtectedJSON("POST /api/lobby/tournaments/{tournament_id}/delete", t.deleteTournament)
	router.APIKeyJSON("GET /api/tournaments/{tournament_id}", t.snapshot)
	router.APIKeyJSON("POST /api/tournaments/{tournament_id}/games", t.startGames)
	router.Socket("GET /ws/tournaments/{tournament_id}", t.pageSocket)
	router.Socket("GET /ws/tournaments/{tournament_id}/events", t.eventsSocket)
	router.ProtectedHTML("GET /games/{game_id}/continue", t.continueGame)
}

// Loops are the background loops app.Run starts: the game-end poller.
func (t *Tournaments) Loops() []func(context.Context) {
	return []func(context.Context){t.pollGameEnds}
}

type errorMessage struct {
	Type    string `json:"type"`
	Message string `json:"message"`
}

func refuse(c *socket.Conn, reason string) {
	c.SendJSON(errorMessage{Type: "error", Message: reason})
	c.Close(socket.StatusRefused, reason)
}

func epochSeconds(t time.Time) float64 {
	return float64(t.UnixMicro()) / 1e6
}
