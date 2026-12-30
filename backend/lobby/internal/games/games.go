package games

import (
	"io"
	"log/slog"
	"net/http"

	"github.com/MahjongRepository/ronin/backend/internal/database"
	"github.com/MahjongRepository/ronin/backend/internal/replayfile"
	"github.com/MahjongRepository/ronin/backend/lobby/internal/account"
	"github.com/MahjongRepository/ronin/backend/lobby/internal/gameserver"
	"github.com/MahjongRepository/ronin/backend/lobby/internal/web"
)

type Config struct {
	ReplayDir       string
	GameServerWSURL string
	GameClientURL   string
	OnSeatHandedOut func(userID string)
}

type Games struct {
	db         *database.DB
	accounts   *account.Accounts
	site       *web.Site
	gameServer *gameserver.Client
	replays    replayfile.Dir
	tiles      *tileImageCache
	cfg        Config
	logger     *slog.Logger
}

func New(conn *database.DB, accounts *account.Accounts, site *web.Site, gameServer *gameserver.Client, cfg Config, logger *slog.Logger) *Games {
	return &Games{
		db:         conn,
		accounts:   accounts,
		site:       site,
		gameServer: gameServer,
		replays:    replayfile.New(cfg.ReplayDir),
		tiles:      newTileImageCache(tileImageCacheEntries, tileImageCacheBytes),
		cfg:        cfg,
		logger:     logger,
	}
}

func (g *Games) Register(router *account.Router) {
	router.ProtectedJSON("GET /api/lobby/history", g.history)
	router.ProtectedJSON("GET /api/lobby/ranked", g.ranked)
	router.ProtectedJSON("GET /api/lobby/stats", g.ownStats)
	router.ProtectedJSON("GET /api/lobby/stats/players", g.playersTable)
	router.ProtectedJSON("GET /api/lobby/stats/yakuman", g.yakuman)
	router.ProtectedJSON("GET /api/lobby/stats/players/{username}", g.playerStats)

	router.Public("GET /api/replays/{game_id}", http.HandlerFunc(g.replay))
	router.Public("GET /api/replays/{game_id}/tenhou.xml", http.HandlerFunc(g.tenhouXML))
	router.Public("GET /api/replays/{game_id}/tenhou.json", http.HandlerFunc(g.tenhouJSON))
	router.Public("GET /api/observe/{game_id}", http.HandlerFunc(g.observe))
	router.Public("GET /api/hand-analysis", http.HandlerFunc(g.handAnalysis))
	router.Public("GET /api/tiles/{file}", http.HandlerFunc(g.tileImage))

	router.ProtectedHTML("GET /play/{game_id}", func(w http.ResponseWriter, r *http.Request, _ *account.Principal) {
		g.site.PlayPage(w, r)
	})
	router.PublicMaybeSignedIn("GET /play/history/{game_id}", g.replayPage)
	router.ProtectedJSON("GET /api/game-session", g.gameSession)
}

func (g *Games) warnUnlessClientGone(r *http.Request, msg string, args ...any) bool {
	if r.Context().Err() != nil {
		return false
	}

	g.logger.Warn(msg, args...)
	return true
}

func writeBytes(w http.ResponseWriter, contentType, cacheControl string, body []byte) {
	w.Header().Set("Content-Type", contentType)
	w.Header().Set("Cache-Control", cacheControl)
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(body)
}

func writeText(w http.ResponseWriter, status int, text, cacheControl string) {
	w.Header().Set("Content-Type", "text/plain; charset=utf-8")
	if cacheControl != "" {
		w.Header().Set("Cache-Control", cacheControl)
	}

	w.WriteHeader(status)
	_, _ = io.WriteString(w, text)
}
