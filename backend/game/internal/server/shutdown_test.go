package server_test

import (
	"database/sql"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"

	"github.com/MahjongRepository/ronin/backend/game/internal/server"
	"github.com/MahjongRepository/ronin/backend/game/internal/session"
)

func TestShutdown_ShouldCloseSocketsWith1012AsDisconnectsBeforeTheSessionDrains(t *testing.T) {
	h := newHarness(t, func(_ *server.Config, c *session.Config) { c.Timing.AITurnDelay = time.Minute })
	h.create("alice")
	ws := h.joinAlice()
	readUntil(t, ws, isGameStarted)

	const leftGameID = "game-0003"
	h.postGame(gameBody(leftGameID, "carol"))
	left := h.dial(leftGameID)
	send(t, left, joinMessage(ticketFor(leftGameID, "carol")))
	readUntil(t, left, isGameStarted)
	err := left.Close(websocket.StatusNormalClosure, "")
	if err != nil {
		t.Fatalf("close carol's socket: %v", err)
	}
	eventually(t, func() bool { return strings.Contains(h.logs.String(), "player left game") })

	closed := awaitClose(t, ws)

	h.shutdown()
	if code := websocket.CloseStatus(<-closed); code != websocket.StatusServiceRestart {
		t.Errorf("close = %d, want 1012", code)
	}

	for _, gameID := range []string{testGameID, leftGameID} {
		var reason sql.NullString
		err = h.openDB(t).QueryRowContext(t.Context(), "SELECT end_reason FROM played_games WHERE id = ?", gameID).Scan(&reason)
		if err != nil {
			t.Fatalf("read the row of %s: %v", gameID, err)
		}
		if reason.String != "abandoned" {
			t.Errorf("end_reason of %s once Shutdown returned = %q, want abandoned", gameID, reason.String)
		}
	}
	if got := h.postGame(gameBody("game-0002", "bob")); got.status != http.StatusServiceUnavailable {
		t.Errorf("POST /games after Shutdown = %d, want 503", got.status)
	}
}

func TestShutdown_WhenAGameIsSaved_ShouldKeepItOpenWithItsLiveRows(t *testing.T) {
	h := newHarness(t, func(_ *server.Config, c *session.Config) { c.Build = "test-build" })
	names := []string{"alice", "bob", "carol", "dave"}
	h.create(names...)

	sockets := make([]*websocket.Conn, 0, len(names))
	for _, name := range names {
		ws := h.dial(testGameID)
		send(t, ws, joinMessage(ticketFor(testGameID, name)))
		sockets = append(sockets, ws)
	}

	closes := make([]<-chan error, 0, len(names))
	for _, ws := range sockets {
		readUntil(t, ws, isGameStarted)
		readUntil(t, ws, isDraw)
		closes = append(closes, awaitClose(t, ws))
	}

	h.shutdown()
	for i, closed := range closes {
		if code := websocket.CloseStatus(<-closed); code != websocket.StatusServiceRestart {
			t.Errorf("close of %s = %d, want 1012", names[i], code)
		}
	}

	conn := h.openDB(t)
	conn.SetMaxOpenConns(1)
	_, err := conn.ExecContext(t.Context(), "ATTACH ? AS live", h.livePath)
	if err != nil {
		t.Fatal(err)
	}

	var open, saved bool
	var steps string
	err = conn.QueryRowContext(t.Context(),
		"SELECT ended_at IS NULL, EXISTS (SELECT 1 FROM live_games WHERE game_id = played_games.id), "+
			"(SELECT COALESCE(GROUP_CONCAT(CAST(step AS TEXT)), '') FROM live_game_steps WHERE game_id = played_games.id) "+
			"FROM played_games WHERE id = ?", testGameID,
	).Scan(&open, &saved, &steps)
	if err != nil {
		t.Fatalf("read the rows of the saved game: %v", err)
	}
	if !open || !saved {
		t.Errorf("after Shutdown the game is open = %t with its live row = %t, want both", open, saved)
	}
	if want := `{"kind":"begin"}`; steps != want {
		t.Errorf("saved steps after Shutdown = %s, want only %s", steps, want)
	}
}
