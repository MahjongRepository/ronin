package games

import (
	"database/sql"
	"io"
	"log/slog"
	"net/http"

	"github.com/MahjongRepository/ronin/backend/game_v2/internal/lobby/account"
	"github.com/MahjongRepository/ronin/backend/game_v2/internal/lobby/gameserver"
	"github.com/MahjongRepository/ronin/backend/game_v2/internal/lobby/web"
	"github.com/MahjongRepository/ronin/backend/game_v2/internal/replayfile"
)

type Config struct {
	ReplayDir       string
	GameServerWSURL string
	GameClientURL   string
}

type Games struct {
	db         *sql.DB
	site       *web.Site
	gameServer *gameserver.Client
	replays    replayfile.Dir
	tiles      *tileImageCache
	cfg        Config
	logger     *slog.Logger
}

func New(conn *sql.DB, site *web.Site, gameServer *gameserver.Client, cfg Config, logger *slog.Logger) *Games {
	return &Games{
		db:         conn,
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
	router.ProtectedJSON("GET /api/lobby/stats", g.ownStats)
	router.ProtectedJSON("GET /api/lobby/stats/players", g.playersTable)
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

func (g *Games) fail(w http.ResponseWriter, r *http.Request, err error) {
	g.logger.Error("request failed", "method", r.Method, "path", r.URL.Path, "error", err)
	g.site.Error(w, r, http.StatusInternalServerError)
}

type errorAnswer struct {
	Error string `json:"error"`
}

func noStoreJSON(w http.ResponseWriter, status int, body any) {
	w.Header().Set("Cache-Control", web.NoStore)
	web.JSON(w, status, body)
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
