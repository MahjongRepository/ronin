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
