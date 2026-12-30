package server

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"sync"
	"sync/atomic"
	"time"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
	"github.com/MahjongRepository/ronin/backend/game/internal/session"
	"github.com/MahjongRepository/ronin/backend/game/internal/tileimage"
	"github.com/MahjongRepository/ronin/backend/internal/cors"
	"github.com/MahjongRepository/ronin/backend/internal/replayfile"
)

type SocketConfig struct {
	PingInterval    time.Duration
	PingTimeout     time.Duration
	SendDeadline    time.Duration
	Rate            float64
	Burst           int
	ResyncRate      float64
	ResyncBurst     int
	FreezeRate      float64
	FreezeBurst     int
	MaxDecodeErrors int
	MaxObservers    int64
}

func DefaultSocketConfig() SocketConfig {
	return SocketConfig{
		PingInterval:    20 * time.Second,
		PingTimeout:     20 * time.Second,
		SendDeadline:    10 * time.Second,
		Rate:            50,
		Burst:           80,
		ResyncRate:      0.2,
		ResyncBurst:     2,
		FreezeRate:      0.5,
		FreezeBurst:     10,
		MaxDecodeErrors: 5,
		MaxObservers:    1000,
	}
}

type Config struct {
	Session        *session.Manager
	Replays        replayfile.Dir
	InternalSecret string
	CORSOrigins    []string
	Version        string
	Commit         string
	Logger         *slog.Logger
	Socket         SocketConfig
	Now            func() time.Time
	AnalyzeHand    func([]tile.Tile, tile.Table) (play.HandAnalysis, error)
}

var ErrConfig = errors.New("invalid server config")

func (c Config) valid() bool {
	k := c.Socket
	switch {
	case c.Session == nil || c.Logger == nil || c.AnalyzeHand == nil || c.InternalSecret == "":
		return false
	case k.PingInterval <= 0 || k.PingTimeout <= 0 || k.SendDeadline <= 0:
		return false
	case k.FreezeRate < 0 || k.FreezeBurst <= 0:
		return false
	case k.Rate < 0 || k.ResyncRate < 0 || k.Burst <= 0 || k.ResyncBurst <= 0 || k.MaxDecodeErrors <= 0 || k.MaxObservers <= 0:
		return false
	}

	return true
}

// Server serves the game server's routes and tracks every socket it accepted, so Shutdown can
// close them.
type Server struct {
	cfg       Config
	log       *slog.Logger
	startedAt int64
	stats     socketStats
	observers atomic.Int64
	router    *Router
	tiles     tileimage.Kit
	handler   http.Handler

	mu      sync.Mutex
	closing bool
	sockets map[*connection]struct{}
	served  sync.WaitGroup
}

// New returns a Server on cfg, its process start taken as now.
func New(cfg Config) (*Server, error) {
	if !cfg.valid() {
		return nil, ErrConfig
	}

	if cfg.Now == nil {
		cfg.Now = time.Now
	}

	tiles, err := tileimage.LoadKit()
	if err != nil {
		return nil, err
	}

	s := &Server{
		cfg:       cfg,
		tiles:     tiles,
		log:       cfg.Logger,
		startedAt: cfg.Now().Unix(),
		sockets:   map[*connection]struct{}{},
	}
	s.stats.closes = initialCloses()
	s.router = newRouter(cfg.Session, cfg.Logger, &s.stats)

	mux := http.NewServeMux()
	mux.HandleFunc("GET /health", s.health)
	mux.HandleFunc("GET /status", s.status)
	mux.HandleFunc("POST /games", s.createGame)
	mux.HandleFunc("GET /games", s.playingGames)
	mux.HandleFunc("DELETE /games/{game_id}", s.withdrawGame)
	mux.HandleFunc("GET /players/{user_id}", s.playerGame)
	mux.HandleFunc("GET /players/{user_id}/game-session", s.playerGameSession)
	mux.HandleFunc("GET /replays/{game_id}/tenhou", s.tenhouReplay)
	mux.HandleFunc("GET /replays/{game_id}/tenhou6", s.tenhou6Replay)
	mux.HandleFunc("GET /analysis/hand", s.analyzeHand)
	mux.HandleFunc("GET /tiles", s.tileImage)
	mux.HandleFunc("GET /ws/{game_id}", s.serveSocket)
	mux.HandleFunc("GET /ws/{game_id}/observe", s.serveObserver)
	s.handler = cors.New(cfg.CORSOrigins, nil, mux)
	return s, nil
}

// Handler returns the handler serving every route.
func (s *Server) Handler() http.Handler {
	return s.handler
}

func (s *Server) Shutdown(ctx context.Context) error {
	conns := s.stopServing()
	s.cfg.Session.KeepSavedGames()
	for _, conn := range conns {
		conn.closeForShutdown()
	}

	drained := make(chan struct{})
	go func() {
		s.served.Wait()
		close(drained)
	}()

	var socketsErr error
	select {
	case <-drained:
	case <-ctx.Done():
		socketsErr = ctx.Err()
		var terminating sync.WaitGroup
		for _, conn := range s.openSockets() {
			terminating.Go(conn.terminate)
		}

		terminating.Wait()
	}

	return errors.Join(socketsErr, s.cfg.Session.Shutdown(ctx))
}

func (s *Server) stopServing() []*connection {
	s.mu.Lock()
	defer s.mu.Unlock()

	s.closing = true
	return s.openSocketsLocked()
}

func (s *Server) openSockets() []*connection {
	s.mu.Lock()
	defer s.mu.Unlock()

	return s.openSocketsLocked()
}

func (s *Server) openSocketsLocked() []*connection {
	conns := make([]*connection, 0, len(s.sockets))
	for conn := range s.sockets {
		conns = append(conns, conn)
	}

	return conns
}

func (s *Server) track(conn *connection) bool {
	s.mu.Lock()
	defer s.mu.Unlock()

	if s.closing {
		return false
	}

	s.sockets[conn] = struct{}{}
	s.served.Add(1)
	return true
}

func (s *Server) untrack(conn *connection) {
	s.mu.Lock()
	defer s.mu.Unlock()

	delete(s.sockets, conn)
	s.served.Done()
}
