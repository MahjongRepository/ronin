package server

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"net/http"
	"strconv"
	"time"

	"github.com/MahjongRepository/ronin/backend/game_v2/internal/auth"
	"github.com/MahjongRepository/ronin/backend/game_v2/internal/replayfile"
	"github.com/MahjongRepository/ronin/backend/game_v2/internal/session"
	"github.com/MahjongRepository/ronin/backend/game_v2/internal/tenhou"
	"github.com/MahjongRepository/ronin/backend/game_v2/internal/wire"
)

const (
	maxRequestBody        = 4096
	createBodyReadTimeout = 10 * time.Second
	logWriteFailed        = "write response"
	logCreateFailed       = "create game failed"
	logReplayUnread       = "read stored replay failed"
	logTenhouFailed       = "tenhou export failed"
	logObserveFailed      = "encode observed records failed"
	statusOK              = "ok"
	statusPending         = "pending"
	cacheControlNone      = "no-store"
)

type errorBody struct {
	Error string `json:"error"`
}

func (s *Server) writeJSON(w http.ResponseWriter, status int, body any) {
	var buf bytes.Buffer
	enc := json.NewEncoder(&buf)
	enc.SetEscapeHTML(false)
	err := enc.Encode(body)
	if err != nil {
		s.log.Error(logWriteFailed, "error", err)
		http.Error(w, "", http.StatusInternalServerError)
		return
	}

	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_, err = w.Write(bytes.TrimSuffix(buf.Bytes(), []byte("\n")))
	if err != nil {
		s.log.Debug(logWriteFailed, "error", err)
	}
}

func (s *Server) writeError(w http.ResponseWriter, status int, message string) {
	s.writeJSON(w, status, errorBody{Error: message})
}

func (s *Server) health(w http.ResponseWriter, _ *http.Request) {
	s.writeJSON(w, http.StatusOK, struct {
		Status  string `json:"status"`
		Version string `json:"version"`
		Commit  string `json:"commit"`
	}{Status: statusOK, Version: s.cfg.Version, Commit: s.cfg.Commit})
}

type statusField struct {
	name  string
	value any
}

func (s *Server) status(w http.ResponseWriter, _ *http.Request) {
	counts := s.cfg.Session.GameCounts()
	stats := s.cfg.Session.Stats()
	lag, measured := s.cfg.Session.QueueDelayMax()
	var lagValue any
	if measured {
		lagValue = lag
	}

	fields := []statusField{
		{"status", statusOK},
		{"version", s.cfg.Version},
		{"commit", s.cfg.Commit},
		{"pending_games", counts.Pending},
		{"active_games", counts.Playing},
		{"capacity_used", counts.Pending + counts.Playing},
		{"max_capacity", s.cfg.Session.Capacity()},
		{"started_at", s.startedAt},
		{"reconnects", stats.Reconnects},
		{"takeovers", stats.Takeovers},
		{"resyncs", stats.Resyncs},
		{"timeouts_turn", stats.TurnTimeouts},
		{"timeouts_meld", stats.MeldTimeouts},
		{"timeouts_round_advance", stats.RoundAdvanceTimeouts},
		{"ai_replacements", stats.AIReplacements},
		{"connections", s.stats.connections.Load()},
		{"connections_accepted", s.stats.accepted.Load()},
		{"messages_in", s.stats.messagesIn.Load()},
		{"bytes_in", s.stats.bytesIn.Load()},
		{"messages_out", s.stats.messagesOut.Load()},
		{"bytes_out", s.stats.bytesOut.Load()},
		{"handling_seconds", time.Duration(s.stats.handlingNanos.Load()).Seconds()},
		{"handled_messages", s.stats.handled.Load()},
		{"malformed_messages", s.stats.malformed.Load()},
		{"rate_limited_messages", s.stats.rateLimited.Load()},
	}
	for _, c := range s.stats.closeCounts() {
		fields = append(fields, statusField{"closes_" + strconv.Itoa(c.code), c.count})
	}

	fields = append(fields, statusField{"loop_lag_max_ms", lagValue})
	s.writeJSON(w, http.StatusOK, orderedObject(fields))
}

type orderedObject []statusField

func (o orderedObject) MarshalJSON() ([]byte, error) {
	buf := []byte{'{'}
	for i, f := range o {
		if i > 0 {
			buf = append(buf, ',')
		}

		buf = strconv.AppendQuote(buf, f.name)
		buf = append(buf, ':')
		value, err := json.Marshal(f.value)
		if err != nil {
			return nil, fmt.Errorf("marshal status field %s: %w", f.name, err)
		}

		buf = append(buf, value...)
	}

	return append(buf, '}'), nil
}

func (s *Server) isInternalCaller(r *http.Request) bool {
	return auth.IsInternalBearer(r.Header.Get("Authorization"), s.cfg.InternalSecret)
}

func (s *Server) playerGame(w http.ResponseWriter, r *http.Request) {
	playing, ok := s.cfg.Session.PlayingGame(r.PathValue("user_id"))
	if !ok {
		s.writeError(w, http.StatusNotFound, "Player is not in a game")
		return
	}

	s.writeJSON(w, http.StatusOK, struct {
		GameID string `json:"game_id"`
	}{GameID: playing.GameID})
}

func (s *Server) playerGameSession(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", cacheControlNone)
	if !s.isInternalCaller(r) {
		s.writeError(w, http.StatusUnauthorized, "Unauthorized")
		return
	}

	playing, ok := s.cfg.Session.PlayingGame(r.PathValue("user_id"))
	if !ok {
		s.writeError(w, http.StatusNotFound, "Player is not in a game")
		return
	}

	s.writeJSON(w, http.StatusOK, struct {
		GameID      string `json:"game_id"`
		Ticket      string `json:"game_ticket"`
		SeatVersion int    `json:"seat_version"`
	}{GameID: playing.GameID, Ticket: playing.Ticket, SeatVersion: playing.SeatVersion})
}

type playingGameJSON struct {
	GameID    string   `json:"game_id"`
	StartedAt float64  `json:"started_at"`
	GameType  string   `json:"game_type"`
	Players   []string `json:"players"`
}

func (s *Server) playingGames(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", cacheControlNone)
	if !s.isInternalCaller(r) {
		s.writeError(w, http.StatusUnauthorized, "Unauthorized")
		return
	}

	playing := s.cfg.Session.PlayingGames()
	games := make([]playingGameJSON, 0, len(playing.Started))
	for _, g := range playing.Started {
		games = append(games, playingGameJSON{
			GameID:    g.GameID,
			StartedAt: float64(g.StartedAt.UnixMicro()) / float64(time.Second/time.Microsecond),
			GameType:  g.GameType,
			Players:   g.Names[:],
		})
	}

	s.writeJSON(w, http.StatusOK, struct {
		Games          []playingGameJSON `json:"games"`
		PlayingUserIDs []string          `json:"playing_user_ids"`
	}{Games: games, PlayingUserIDs: playing.UserIDs})
}

func (s *Server) observeGame(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", cacheControlNone)
	if !s.isInternalCaller(r) {
		s.writeError(w, http.StatusUnauthorized, "Unauthorized")
		return
	}

	from := 0
	query := r.URL.Query()
	if query.Has("from") {
		n, err := strconv.Atoi(query.Get("from"))
		if err != nil || n < 0 {
			s.writeError(w, http.StatusBadRequest, "Invalid cursor")
			return
		}

		from = n
	}

	gameID := r.PathValue("game_id")
	seen, ok := s.cfg.Session.Observe(gameID, from)
	if !ok {
		s.writeError(w, http.StatusNotFound, "Game not found")
		return
	}

	version := wire.WithoutVersionRecord
	if from == 0 && len(seen.Records) > 0 {
		version = wire.WithVersionRecord
	}

	records, err := wire.EncodeObserverRecords(seen.Records, version)
	if err != nil {
		s.log.Error(logObserveFailed, "game_id", gameID, "error", err)
		s.writeError(w, http.StatusInternalServerError, "Internal server error")
		return
	}

	players := make(wire.Array, 0, len(seen.Game.Names))
	for _, name := range seen.Game.Names {
		players = append(players, wire.Str(name))
	}

	stamps := make(wire.Array, 0, len(seen.Stamps))
	for _, stamp := range seen.Stamps {
		stamps = append(stamps, wire.Int(stamp.Milliseconds()))
	}

	stickers := make(wire.Array, 0, len(seen.Stickers))
	for _, sticker := range seen.Stickers {
		stickers = append(stickers, wire.StrMap{
			{Key: "stamp", Value: wire.Int(sticker.Stamp.Milliseconds())},
			{Key: "seat", Value: wire.Int(sticker.Seat.Index())},
			{Key: "character", Value: wire.Int(sticker.Character)},
			{Key: "sticker", Value: wire.Int(sticker.Sticker)},
		})
	}

	body := wire.EncodeStrMap(wire.StrMap{
		{Key: "started_at", Value: wire.Int(seen.Game.StartedAt.UnixMilli())},
		{Key: "game_type", Value: wire.Str(seen.Game.GameType)},
		{Key: "players", Value: players},
		{Key: "available_in_ms", Value: wire.Int(seen.AvailableIn.Milliseconds())},
		{Key: "next", Value: wire.Int(seen.Next)},
		{Key: "ended", Value: wire.Bool(seen.Ended)},
		{Key: "records", Value: wire.Bin(records)},
		{Key: "stamps", Value: stamps},
		{Key: "stickers", Value: stickers},
		{Key: "cutoff_ms", Value: wire.Int(seen.Cutoff.Milliseconds())},
	})
	w.Header().Set("Content-Type", "application/msgpack")
	w.WriteHeader(http.StatusOK)
	_, err = w.Write(body)
	if err != nil {
		s.log.Debug(logWriteFailed, "error", err)
	}
}

func (s *Server) withdrawGame(w http.ResponseWriter, r *http.Request) {
	if !s.isInternalCaller(r) {
		s.writeError(w, http.StatusUnauthorized, "Unauthorized")
		return
	}

	gameID := r.PathValue("game_id")
	if !replayfile.IsValidGameID(gameID) {
		w.WriteHeader(http.StatusNoContent)
		return
	}

	if !s.cfg.Session.WithdrawGame(gameID) {
		s.writeError(w, http.StatusConflict, "Game already joined")
		return
	}

	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) tenhouReplay(w http.ResponseWriter, r *http.Request) {
	s.serveTenhouExport(w, r, "application/xml", convertTenhouXML)
}

func (s *Server) tenhou6Replay(w http.ResponseWriter, r *http.Request) {
	s.serveTenhouExport(w, r, "application/json", tenhou.ConvertJSON)
}

func (s *Server) serveTenhouExport(w http.ResponseWriter, r *http.Request, contentType string, convert func([]byte) ([]byte, error)) {
	if !s.isInternalCaller(r) {
		s.writeError(w, http.StatusUnauthorized, "Unauthorized")
		return
	}

	gameID := r.PathValue("game_id")
	compressed, err := s.cfg.Replays.Read(gameID)
	if err != nil {
		if !errors.Is(err, replayfile.ErrInvalidGameID) && !errors.Is(err, fs.ErrNotExist) {
			s.log.Warn(logReplayUnread, "game_id", gameID, "error", err)
		}

		s.writeError(w, http.StatusNotFound, "Replay not found")
		return
	}

	exported, err := exportTenhou(compressed, convert)
	if errors.Is(err, tenhou.ErrNoGameEnd) {
		s.writeError(w, http.StatusUnprocessableEntity, "Replay has no game end")
		return
	}

	if err != nil {
		s.log.Error(logTenhouFailed, "game_id", gameID, "error", err)
		s.writeError(w, http.StatusInternalServerError, "Internal server error")
		return
	}

	w.Header().Set("Content-Type", contentType)
	w.WriteHeader(http.StatusOK)
	_, err = w.Write(exported)
	if err != nil {
		s.log.Debug(logWriteFailed, "error", err)
	}
}

func convertTenhouXML(content []byte) ([]byte, error) {
	xml, err := tenhou.Convert(content)
	return []byte(xml), err
}

func exportTenhou(compressed []byte, convert func([]byte) ([]byte, error)) ([]byte, error) {
	content, err := replayfile.Decompress(compressed, wire.MaxReplayBytes)
	if err != nil {
		return nil, err
	}

	return convert(content)
}

func (s *Server) createGame(w http.ResponseWriter, r *http.Request) {
	err := http.NewResponseController(w).SetReadDeadline(time.Now().Add(createBodyReadTimeout))
	if err != nil {
		s.log.Error(logCreateFailed, "error", err)
		s.writeError(w, http.StatusInternalServerError, "Internal server error")
		return
	}

	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxRequestBody))
	if err != nil {
		if _, tooLarge := errors.AsType[*http.MaxBytesError](err); tooLarge {
			s.writeError(w, http.StatusRequestEntityTooLarge, "Request body too large")
			return
		}

		s.writeError(w, http.StatusBadRequest, "Client disconnected")
		return
	}

	request, ok := parseCreateGame(body)
	if !ok {
		s.writeError(w, http.StatusBadRequest, "Invalid request body")
		return
	}

	if ticketError := s.ticketError(request); ticketError != "" {
		s.writeError(w, http.StatusBadRequest, ticketError)
		return
	}

	err = s.cfg.Session.CreatePendingGame(request.gameID, request.players, request.seating)
	if err != nil {
		status, message := creationRefusal(err)
		if status == http.StatusInternalServerError {
			s.log.Error(logCreateFailed, "game_id", request.gameID, "error", err)
		}

		s.writeError(w, status, message)
		return
	}

	s.writeJSON(w, http.StatusCreated, struct {
		GameID string `json:"game_id"`
		Status string `json:"status"`
	}{GameID: request.gameID, Status: statusPending})
}

func (s *Server) ticketError(request createGameRequest) string {
	now := s.cfg.Now()
	for _, player := range request.players {
		ticket, err := auth.VerifyTicket(player.Ticket, s.cfg.TicketSecret, now)
		switch {
		case err != nil:
			return "Invalid or expired game ticket"
		case ticket.RoomID != request.gameID:
			return "Ticket game_id mismatch"
		case ticket.Username != player.Name || ticket.UserID != player.UserID:
			return "Ticket identity mismatch"
		}
	}

	return ""
}

func creationRefusal(err error) (int, string) {
	switch {
	case errors.Is(err, session.ErrPlayerPlaying):
		return http.StatusConflict, "Player already in a game"
	case errors.Is(err, session.ErrAtCapacity):
		return http.StatusServiceUnavailable, "Server at capacity"
	case errors.Is(err, session.ErrShuttingDown):
		return http.StatusServiceUnavailable, "Server is shutting down"
	case errors.Is(err, session.ErrGameExists), errors.Is(err, session.ErrGameWithdrawn):
		return http.StatusConflict, "Game with this ID already exists"
	case errors.Is(err, session.ErrPlayerCount):
		return http.StatusBadRequest, "Invalid request body"
	}

	return http.StatusInternalServerError, "Internal server error"
}
