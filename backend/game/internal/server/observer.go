package server

import (
	"context"
	"net/http"
	"runtime/debug"
	"strconv"
	"sync"

	"github.com/coder/websocket"

	"github.com/MahjongRepository/ronin/backend/game/internal/session"
	"github.com/MahjongRepository/ronin/backend/game/internal/wire"
)

const (
	logObserverLeft   = "observer disconnected"
	logObserverFailed = "observer failed"
	logObserversFull  = "observer refused, too many are connected"
)

const (
	closeNotObserved    = websocket.StatusCode(4010)
	notObservedReason   = "not_observed"
	observeEndedReason  = "observe_ended"
	observerReadLimit   = 1 << 10
	invalidCursorReason = "invalid_cursor"
	observersFullReason = "too_many_observers"
	observerSpokeReason = "unexpected_message"
)

func (s *Server) serveObserver(w http.ResponseWriter, r *http.Request) {
	from, ok := observeCursor(r)
	if !ok {
		http.Error(w, invalidCursorReason, http.StatusBadRequest)
		return
	}

	defer s.observers.Add(-1)
	if s.observers.Add(1) > s.cfg.Socket.MaxObservers {
		s.log.Warn(logObserversFull, "game_id", r.PathValue("game_id"))
		http.Error(w, observersFullReason, http.StatusServiceUnavailable)
		return
	}

	conn := s.acceptSocket(w, r)
	if conn == nil {
		return
	}
	defer s.untrack(conn)

	conn.ws.SetReadLimit(observerReadLimit)
	var reading sync.WaitGroup
	defer reading.Wait()
	s.serveConnection(r.Context(), conn, func(ctx context.Context) {
		defer func() {
			if recovered := recover(); recovered != nil {
				conn.log.Error(logObserverFailed, "panic", recovered, "stack", string(debug.Stack()))
				conn.closeUncounted(websocket.StatusInternalError, internalErrorReason)
			}
		}()

		ctx, leave := context.WithCancel(ctx)
		defer leave()

		reading.Go(func() {
			defer leave()
			awaitLeaving(context.WithoutCancel(ctx), conn)
		})
		s.showGame(ctx, conn, from)
		conn.log.Info(logObserverLeft)
	})
}

func awaitLeaving(ctx context.Context, conn *connection) {
	_, _, err := conn.ws.Reader(ctx)
	if err == nil {
		conn.closeUncounted(websocket.StatusPolicyViolation, observerSpokeReason)
	}
}

func observeCursor(r *http.Request) (int, bool) {
	query := r.URL.Query()
	if !query.Has("from") {
		return 0, true
	}

	from, err := strconv.Atoi(query.Get("from"))
	return from, err == nil && from >= 0
}

func (s *Server) showGame(ctx context.Context, conn *connection, from int) {
	ctx, stop := context.WithCancel(ctx)
	defer stop()

	first := from == 0
	failed := false
	found := s.cfg.Session.Observe(ctx, conn.gameID, from, func(seen session.Observation) {
		body, err := encodeObservation(seen, first)
		if err != nil {
			conn.log.Error(logObserverFailed, "error", err)
			failed = true
			stop()
			return
		}

		first = first && len(seen.Records) == 0
		conn.Send(body)
	})

	switch {
	case failed:
		conn.closeUncounted(websocket.StatusInternalError, internalErrorReason)
	case !found:
		conn.closeUncounted(closeNotObserved, notObservedReason)
	case ctx.Err() == nil:
		conn.closeUncounted(websocket.StatusNormalClosure, observeEndedReason)
	}
}

func encodeObservation(seen session.Observation, first bool) ([]byte, error) {
	version := wire.WithoutVersionRecord
	if first && len(seen.Records) > 0 {
		version = wire.WithVersionRecord
	}

	records, err := wire.EncodeObserverRecords(seen.Records, version)
	if err != nil {
		return nil, err
	}

	players := make(wire.Array, 0, len(seen.Game.NamesFromEast))
	for _, name := range seen.Game.NamesFromEast {
		players = append(players, wire.Str(name))
	}

	stickers := make(wire.Array, 0, len(seen.Stickers))
	for _, sticker := range seen.Stickers {
		stickers = append(stickers, wire.StrMap{
			{Key: "age_ms", Value: wire.Int(sticker.Age.Milliseconds())},
			{Key: "seat", Value: wire.Int(sticker.Seat.Index())},
			{Key: "character", Value: wire.Int(sticker.Character)},
			{Key: "sticker", Value: wire.Int(sticker.Sticker)},
		})
	}

	return wire.EncodeStrMap(wire.StrMap{
		{Key: "game_type", Value: wire.Str(seen.Game.GameType)},
		{Key: "players", Value: players},
		{Key: "delay_ms", Value: wire.Int(seen.Game.ObserveDelay.Milliseconds())},
		{Key: "available_in_ms", Value: wire.Int(seen.AvailableIn.Milliseconds())},
		{Key: "next", Value: wire.Int(seen.Next)},
		{Key: "ended", Value: wire.Bool(seen.Ended)},
		{Key: "records", Value: wire.Bin(records)},
		{Key: "stickers", Value: stickers},
	}), nil
}
