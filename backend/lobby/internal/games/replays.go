package games

import (
	"errors"
	"net/http"
	"strings"
	"unicode/utf8"

	"github.com/MahjongRepository/ronin/backend/internal/replayfile"
	"github.com/MahjongRepository/ronin/backend/lobby/internal/gameserver"
	"github.com/MahjongRepository/ronin/backend/lobby/internal/web"
)

const (
	immutableCacheControl    = "public, max-age=31536000, immutable"
	tenhouCacheControl       = "public, max-age=3600"
	handAnalysisCacheControl = "public, max-age=3600"
	tileImageCacheControl    = "public, max-age=86400"
	maxTileNotationChars     = 1024
	maxTileHeightChars       = 8
	tileImageSuffix          = ".svg"
	notFoundText             = "Not found"
)

func (g *Games) replay(w http.ResponseWriter, r *http.Request) {
	content, err := g.replays.Read(r.PathValue("game_id"))
	if err != nil {
		writeText(w, http.StatusNotFound, notFoundText, "")
		return
	}

	w.Header().Set("Content-Encoding", "gzip")
	writeBytes(w, "application/msgpack", immutableCacheControl, content)
}

func (g *Games) tenhouXML(w http.ResponseWriter, r *http.Request) {
	g.tenhouDownload(w, r, gameserver.TenhouXML, "application/xml", "xml")
}

func (g *Games) tenhouJSON(w http.ResponseWriter, r *http.Request) {
	g.tenhouDownload(w, r, gameserver.TenhouJSON, "application/json", "json")
}

func (g *Games) tenhouDownload(w http.ResponseWriter, r *http.Request, export, contentType, extension string) {
	gameID := r.PathValue("game_id")
	if !replayfile.IsValidGameID(gameID) {
		writeText(w, http.StatusNotFound, notFoundText, "")
		return
	}

	log, err := g.gameServer.TenhouReplay(r.Context(), gameID, export)
	switch {
	case errors.Is(err, gameserver.ErrNotFound):
		writeText(w, http.StatusNotFound, notFoundText, "")
		return
	case errors.Is(err, gameserver.ErrNoTenhouLog):
		writeText(w, http.StatusUnprocessableEntity, "This game has no Tenhou export", "")
		return
	case err != nil:
		if g.warnUnlessClientGone(r, "tenhou replay export failed", "game_id", gameID, "export", export, "error", err) {
			writeText(w, http.StatusBadGateway, "Tenhou export failed", "")
		}

		return
	}

	w.Header().Set("Content-Disposition", `attachment; filename="`+gameID+"."+extension+`"`)
	writeBytes(w, contentType, tenhouCacheControl, log)
}

func (g *Games) observe(w http.ResponseWriter, r *http.Request) {
	gameID := r.PathValue("game_id")
	if !replayfile.IsValidGameID(gameID) {
		writeText(w, http.StatusNotFound, notFoundText, web.NoStore)
		return
	}

	web.NoStoreJSON(w, http.StatusOK, struct {
		WSURL string `json:"ws_url"`
	}{WSURL: gameserver.ObserveURL(g.cfg.GameServerWSURL, gameID)})
}

func (g *Games) answerRefusable(w http.ResponseWriter, r *http.Request, err error, failure string) bool {
	if refusal, refused := errors.AsType[*gameserver.RefusedError](err); refused {
		web.JSON(w, http.StatusBadRequest, web.ErrorAnswer{Error: refusal.Code})
		return false
	}

	if err != nil {
		if g.warnUnlessClientGone(r, failure, "error", err) {
			web.JSON(w, http.StatusBadGateway, web.ErrorAnswer{Error: "unavailable"})
		}

		return false
	}

	return true
}

func (g *Games) handAnalysis(w http.ResponseWriter, r *http.Request) {
	query := r.URL.Query()
	analysis, err := g.gameServer.HandAnalysis(r.Context(), query.Get("q"), gameserver.Mode(query.Get("mode")))
	if g.answerRefusable(w, r, err, "hand analysis failed") {
		writeBytes(w, "application/json", handAnalysisCacheControl, analysis)
	}
}

func (g *Games) tileImage(w http.ResponseWriter, r *http.Request) {
	notation, isSVG := strings.CutSuffix(r.PathValue("file"), tileImageSuffix)
	if !isSVG {
		writeText(w, http.StatusNotFound, notFoundText, "")
		return
	}

	query := r.URL.Query()
	key := tileImageKey{notation: notation, height: query.Get("h"), hasHeight: query.Has("h")}
	if utf8.RuneCountInString(notation) > maxTileNotationChars {
		web.JSON(w, http.StatusBadRequest, web.ErrorAnswer{Error: "too_many_tiles"})
		return
	}

	if utf8.RuneCountInString(key.height) > maxTileHeightChars {
		web.JSON(w, http.StatusBadRequest, web.ErrorAnswer{Error: "invalid_height"})
		return
	}

	image, cached := g.tiles.get(key)
	if !cached {
		var err error
		image, err = g.gameServer.TileImage(r.Context(), key.notation, key.height, key.hasHeight)
		if !g.answerRefusable(w, r, err, "tile image failed") {
			return
		}

		g.tiles.put(key, image)
	}

	writeBytes(w, "image/svg+xml", tileImageCacheControl, image)
}
