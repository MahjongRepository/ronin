package server

import (
	"errors"
	"net/http"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
)

const tilesPerSet = 3

type improvingBody struct {
	Tile string `json:"tile"`
	Left uint8  `json:"left"`
}

type acceptanceBody struct {
	Kinds      int             `json:"kinds"`
	Tiles      int             `json:"tiles"`
	SecondStep *int            `json:"second_step,omitempty"`
	Improving  []improvingBody `json:"improving"`
}

type drawsBody struct {
	Shanten int `json:"shanten"`
	acceptanceBody
}

type discardBody struct {
	Discard string `json:"discard"`
	Shanten int    `json:"shanten"`
	acceptanceBody
}

type discardsBody struct {
	Shanten  int           `json:"shanten"`
	Discards []discardBody `json:"discards"`
}

type analysisBody struct {
	Hand    []string `json:"hand"`
	All     any      `json:"all"`
	Regular any      `json:"regular"`
}

func (s *Server) analyzeHand(w http.ResponseWriter, r *http.Request) {
	if !s.isInternalCaller(r) {
		s.writeError(w, http.StatusUnauthorized, "Unauthorized")
		return
	}

	hand, err := tile.ParseTiles(r.URL.Query().Get("q"))
	if err != nil {
		s.writeError(w, http.StatusBadRequest, "invalid_notation")
		return
	}

	table, ok := analysisTableOf(r.URL.Query().Get("mode"))
	if !ok {
		s.writeError(w, http.StatusBadRequest, "invalid_mode")
		return
	}

	analysis, err := s.cfg.AnalyzeHand(hand, table)
	if err != nil {
		s.writeError(w, http.StatusBadRequest, analysisErrorCode(err))
		return
	}

	faces := make([]string, len(hand))
	for i, t := range hand {
		faces[i] = t.String()
	}

	drawsOnly := len(hand)%tilesPerSet == 1
	s.writeJSON(w, http.StatusOK, analysisBody{
		Hand:    faces,
		All:     efficiencyBody(analysis.All, analysis.Left, drawsOnly),
		Regular: efficiencyBody(analysis.Regular, analysis.Left, drawsOnly),
	})
}

func analysisTableOf(mode string) (tile.Table, bool) {
	switch mode {
	case "":
		return tile.FourPlayer, true
	case modeSanma:
		return tile.ThreePlayer, true
	default:
		return tile.FourPlayer, false
	}
}

func analysisErrorCode(err error) string {
	if _, ok := errors.AsType[tile.UnusedKindError](err); ok {
		return "unused_kind"
	}

	if _, ok := errors.AsType[tile.TooManyCopiesError](err); ok {
		return "too_many_copies"
	}

	if _, ok := errors.AsType[tile.TooManyTilesError](err); ok {
		return "too_many_tiles"
	}

	return "invalid_tile_count"
}

func efficiencyBody(efficiency play.HandEfficiency, left [tile.KindCount]uint8, drawsOnly bool) any {
	if drawsOnly {
		return drawsBody{Shanten: efficiency.Shanten, acceptanceBody: newAcceptanceBody(efficiency.Draws, left)}
	}

	discards := make([]discardBody, len(efficiency.Discards))
	for i, row := range efficiency.Discards {
		discards[i] = discardBody{Discard: row.Discard.String(), Shanten: row.Shanten, acceptanceBody: newAcceptanceBody(row.Acceptance, left)}
	}

	return discardsBody{Shanten: efficiency.Shanten, Discards: discards}
}

func newAcceptanceBody(acceptance play.Acceptance, left [tile.KindCount]uint8) acceptanceBody {
	improving := make([]improvingBody, 0, acceptance.Improving.Len())
	for kind := range acceptance.Improving.All() {
		face, _ := tile.NewTile(kind)
		improving = append(improving, improvingBody{Tile: face.String(), Left: left[kind]})
	}

	body := acceptanceBody{Kinds: acceptance.Improving.Len(), Tiles: acceptance.Tiles, Improving: improving}
	if acceptance.SecondStep.Counted {
		body.SecondStep = &acceptance.SecondStep.Tiles
	}

	return body
}
