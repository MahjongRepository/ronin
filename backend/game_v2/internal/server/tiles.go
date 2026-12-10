package server

import (
	"errors"
	"net/http"
	"strconv"

	"github.com/MahjongRepository/ronin/backend/game_v2/internal/tileimage"
)

func (s *Server) tileImage(w http.ResponseWriter, r *http.Request) {
	if !s.isInternalCaller(r) {
		s.writeError(w, http.StatusUnauthorized, "Unauthorized")
		return
	}

	height, ok := tileImageHeight(r.URL.Query().Get("h"))
	if !ok {
		s.writeError(w, http.StatusBadRequest, "invalid_height")
		return
	}

	notation := r.URL.Query().Get("q")
	items, err := tileimage.Parse(notation)
	if err != nil {
		s.writeError(w, http.StatusBadRequest, tileImageErrorCode(err))
		return
	}

	w.Header().Set("Content-Type", "image/svg+xml")
	w.WriteHeader(http.StatusOK)
	_, err = w.Write([]byte(s.tiles.Render(items, height, notation)))
	if err != nil {
		s.log.Debug(logWriteFailed, "error", err)
	}
}

func tileImageHeight(text string) (int, bool) {
	if text == "" {
		return tileimage.DefaultHeight, true
	}

	height, err := strconv.Atoi(text)
	if err != nil || height < tileimage.MinHeight || height > tileimage.MaxHeight {
		return 0, false
	}

	return height, true
}

func tileImageErrorCode(err error) string {
	if errors.Is(err, tileimage.ErrTooManyTiles) {
		return "too_many_tiles"
	}

	return "invalid_notation"
}
