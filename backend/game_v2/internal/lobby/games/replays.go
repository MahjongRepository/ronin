package games

import (
	"errors"
	"net/http"
	"strconv"
	"strings"
	"unicode/utf8"

	"github.com/MahjongRepository/ronin/backend/game_v2/internal/lobby/gameserver"
	"github.com/MahjongRepository/ronin/backend/game_v2/internal/lobby/web"
	"github.com/MahjongRepository/ronin/backend/game_v2/internal/replayfile"
)

const (
	immutableCacheControl    = "public, max-age=31536000, immutable"
	tenhouCacheControl       = "public, max-age=3600"
	handAnalysisCacheControl = "public, max-age=3600"
	tileImageCacheControl    = "public, max-age=86400"
	maxObserveCursorChars    = 9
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
	case errors.Is(err, gameserver.ErrUnfinished):
		writeText(w, http.StatusUnprocessableEntity, "Tenhou export needs a finished game", "")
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

func isObserveCursor(raw string) bool {
	return raw != "" && len(raw) <= maxObserveCursorChars && strings.Trim(raw, "0123456789") == ""
}

func (g *Games) observe(w http.ResponseWriter, r *http.Request) {
	gameID := r.PathValue("game_id")
	if !replayfile.IsValidGameID(gameID) {
		writeText(w, http.StatusNotFound, notFoundText, web.NoStore)
		return
	}

	raw := "0"
	if query := r.URL.Query(); query.Has("from") {
		raw = query.Get("from")
	}

	if !isObserveCursor(raw) {
		writeText(w, http.StatusBadRequest, "Bad from", web.NoStore)
		return
	}

	from, _ := strconv.Atoi(raw)
	records, err := g.gameServer.Observe(r.Context(), gameID, from)
	switch {
	case errors.Is(err, gameserver.ErrNotFound):
		writeText(w, http.StatusNotFound, notFoundText, web.NoStore)
	case err != nil:
		if g.warnUnlessClientGone(r, "observe stream fetch failed", "game_id", gameID, "error", err) {
			writeText(w, http.StatusServiceUnavailable, "Observe unavailable", web.NoStore)
		}
	default:
		writeBytes(w, "application/msgpack", web.NoStore, records)
	}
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
	analysis, err := g.gameServer.HandAnalysis(r.Context(), r.URL.Query().Get("q"))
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
