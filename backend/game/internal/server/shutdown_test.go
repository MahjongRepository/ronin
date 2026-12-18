package server_test

import (
	"net/http"
	"testing"

	"github.com/coder/websocket"
)

func TestShutdown_ShouldCloseSocketsWith1012AsDisconnectsBeforeTheSessionDrains(t *testing.T) {
	h := newHarness(t)
	h.create("alice")
	ws := h.joinAlice()
	readUntil(t, ws, isGameStarted)

	closed := awaitClose(t, ws)

	h.shutdown()
	if code := websocket.CloseStatus(<-closed); code != websocket.StatusServiceRestart {
		t.Errorf("close = %d, want 1012", code)
	}

	var rows int
	err := h.openDB(t).QueryRowContext(t.Context(), "SELECT COUNT(*) FROM played_games WHERE id = ?", testGameID).Scan(&rows)
	if err != nil {
		t.Fatalf("count the game's rows: %v", err)
	}
	if rows != 0 {
		t.Errorf("the solo game's row was kept once Shutdown returned, want it discarded through the disconnect")
	}
	if got := h.postGame(gameBody("game-0002", "bob")); got.status != http.StatusServiceUnavailable {
		t.Errorf("POST /games after Shutdown = %d, want 503", got.status)
	}
}
