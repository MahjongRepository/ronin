package main

import (
	"bufio"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"syscall"
	"testing"
	"time"

	"github.com/coder/websocket"

	"github.com/MahjongRepository/ronin/backend/game/internal/messaging"
	"github.com/MahjongRepository/ronin/backend/game/internal/server"
	"github.com/MahjongRepository/ronin/backend/game/internal/store"
	"github.com/MahjongRepository/ronin/backend/game/internal/wire"
)

func TestRunLogged_WhenTheAddressIsTaken_ShouldFailBeforeClosingUnfinishedGames(t *testing.T) {
	logger := slog.New(slog.DiscardHandler)
	cfg := config{databasePath: filepath.Join(t.TempDir(), "games.db"), replayDir: t.TempDir()}
	db, err := store.Open(t.Context(), cfg.databasePath, logger)
	if err != nil {
		t.Fatal(err)
	}

	start := store.GameStart{GameID: "game-unfinished", StartedAt: time.Now(), GameType: "hanchan"}
	err = errors.Join(db.RecordStart(t.Context(), start), db.Close())
	if err != nil {
		t.Fatal(err)
	}

	taken, err := (&net.ListenConfig{}).Listen(t.Context(), "tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer closeChecked(t, taken)

	err = runLogged(t.Context(), taken.Addr().String(), cfg, logger)
	if !errors.Is(err, syscall.EADDRINUSE) {
		t.Errorf("runLogged error = %v, want the address in use", err)
	}
	if got := unfinishedRows(t, cfg.databasePath); got != 1 {
		t.Errorf("unfinished rows = %d, want the seeded 1", got)
	}
}

func TestRunLogged_WhenGamesWereLeftUnfinished_ShouldRestoreThisBuildsGameAndCloseTheOthersAsErrors(t *testing.T) {
	const restorable, ofAnotherBuild, malformed, finished = "game-0001", "game-0002", "game-0003", "game-0004"
	cfg := config{
		capacity:       1,
		databasePath:   filepath.Join(t.TempDir(), "games.db"),
		replayDir:      t.TempDir(),
		internalSecret: "internal-secret",
		socket:         server.DefaultSocketConfig(),
		saveGames:      true,
		commit:         "this-build",
	}
	base, stop := startLogged(t, cfg)
	startGame(t, base, cfg)
	stop()

	conn, err := sql.Open("sqlite", cfg.databasePath)
	if err != nil {
		t.Fatal(err)
	}
	defer closeChecked(t, conn)
	conn.SetMaxOpenConns(1)

	_, err = conn.ExecContext(t.Context(), "ATTACH ? AS live", liveGamesPath(cfg.databasePath))
	if err != nil {
		t.Fatal(err)
	}

	var leaves int
	err = conn.QueryRowContext(t.Context(),
		"SELECT COUNT(*) FROM live_game_steps WHERE CAST(step AS TEXT) LIKE '%seat_control%'").Scan(&leaves)
	if err != nil || leaves != 0 {
		t.Errorf("a clean stop saved %d seat changes, %v, want every player still seated", leaves, err)
	}

	for id, damage := range map[string]string{
		ofAnotherBuild: "UPDATE live_games SET build = 'another-build' WHERE game_id = ?1",
		malformed:      "UPDATE live_games SET start = '{' WHERE game_id = ?1",
		finished:       "UPDATE played_games SET ended_at = started_at, end_reason = 'completed' WHERE id = ?1",
	} {
		for _, statement := range []string{
			"INSERT INTO played_games SELECT ?1, started_at, ended_at, end_reason, data FROM played_games WHERE id = ?2",
			"INSERT INTO live_games SELECT ?1, build, start FROM live_games WHERE game_id = ?2",
			damage,
		} {
			_, err = conn.ExecContext(t.Context(), statement, id, restorable)
			if err != nil {
				t.Fatalf("%s: %v", statement, err)
			}
		}
	}

	rowsOf := func(id string) (rows string) {
		scanErr := conn.QueryRowContext(t.Context(),
			"SELECT COALESCE(end_reason, 'open') || ', ' || (SELECT COUNT(*) FROM live_games WHERE game_id = id) || ' live' "+
				"FROM played_games WHERE id = ?", id).Scan(&rows)
		if scanErr != nil {
			t.Fatal(scanErr)
		}

		return rows
	}

	base, stop = startLogged(t, cfg)
	for id, want := range map[string]string{
		restorable: "open, 1 live", ofAnotherBuild: "error, 0 live", malformed: "error, 0 live",
		finished: "completed, 0 live",
	} {
		if got := rowsOf(id); got != want {
			t.Errorf("rows of %s after the start = %s, want %s", id, got, want)
		}
	}

	status, seat := callInternal(t, cfg, http.MethodGet, base+"/players/user-alice/game-session", http.NoBody)
	if status != http.StatusOK || !strings.Contains(seat, restorable) || !strings.Contains(seat, "ticket-alice") {
		t.Errorf("alice's seat lookup after the start = %d %s, want her seat in %s", status, seat, restorable)
	}
	stop()

	for _, saveGames := range []bool{false, true} {
		cfg.saveGames = saveGames
		_, stop = startLogged(t, cfg)
		if got := rowsOf(restorable); !strings.HasPrefix(got, "error, ") {
			t.Errorf("rows of %s with saving on = %t after a start without it = %s, want it closed for good", restorable, saveGames, got)
		}
		stop()
	}
	if got := rowsOf(restorable); got != "error, 0 live" {
		t.Errorf("rows of %s once saving is on again = %s, want its saved rows dropped", restorable, got)
	}
}

func TestServe_WhenServingFails_ShouldShutTheServerDownBeforeReturning(t *testing.T) {
	srv, cfg := testServer(t)
	listener, err := (&net.ListenConfig{}).Listen(t.Context(), "tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	closeChecked(t, listener)

	err = serve(t.Context(), listener, srv, slog.New(slog.DiscardHandler), func() {})
	if !errors.Is(err, net.ErrClosed) {
		t.Fatalf("serve error = %v, want the closed listener", err)
	}

	httpServer := httptest.NewServer(srv.Handler())
	t.Cleanup(httpServer.Close)
	request, err := http.NewRequestWithContext(
		t.Context(), http.MethodPost, httpServer.URL+"/games", gameRequest(t),
	)
	if err != nil {
		t.Fatal(err)
	}

	request.Header.Set("Authorization", "Bearer "+cfg.internalSecret)

	answer, err := httpServer.Client().Do(request)
	if err != nil {
		t.Fatal(err)
	}
	defer closeChecked(t, answer.Body)

	if answer.StatusCode != http.StatusServiceUnavailable {
		t.Errorf("POST /games after a failed serve = %d, want 503", answer.StatusCode)
	}
}

func TestServe_WhenARequestIsStillOpenAtShutdown_ShouldCloseSocketsWithoutWaitingForIt(t *testing.T) {
	srv, cfg := testServer(t)
	listener, err := (&net.ListenConfig{}).Listen(t.Context(), "tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}

	ctx, stop := context.WithCancel(t.Context())
	served := make(chan error, 1)
	go func() {
		served <- serve(ctx, listener, srv, slog.New(slog.DiscardHandler), func() {})
	}()

	base := "http://" + listener.Addr().String()
	ws, _, err := websocket.Dial(t.Context(), "ws"+strings.TrimPrefix(base, "http")+"/ws/game-0001", nil) //nolint:bodyclose // websocket.Dial closes the response body itself
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = ws.CloseNow() }()

	request, err := (&net.Dialer{}).DialContext(t.Context(), "tcp", listener.Addr().String())
	if err != nil {
		t.Fatal(err)
	}
	defer closeChecked(t, request)

	answers := bufio.NewReader(request)
	_, err = io.WriteString(request, "POST /games HTTP/1.1\r\nHost: game\r\nAuthorization: Bearer "+cfg.internalSecret+
		"\r\nContent-Length: 2\r\nExpect: 100-continue\r\n\r\n")
	if err != nil {
		t.Fatal(err)
	}

	status, err := answers.ReadString('\n')
	if err != nil || !strings.Contains(status, "100 Continue") {
		t.Fatalf("interim answer = %q, %v; want 100 Continue once the handler reads the body", status, err)
	}

	_, err = answers.ReadString('\n')
	if err != nil {
		t.Fatal(err)
	}

	stop()
	_, _, err = ws.Read(t.Context())
	if code := websocket.CloseStatus(err); code != websocket.StatusServiceRestart {
		t.Errorf("socket read = %v, want close 1012", err)
	}

	err = request.SetReadDeadline(time.Now())
	if err != nil {
		t.Fatal(err)
	}

	_, err = answers.ReadString('\n')
	if !errors.Is(err, os.ErrDeadlineExceeded) {
		t.Errorf("request answer read = %v, want the request still open when the socket closed", err)
	}

	_, err = io.WriteString(request, "{}")
	if err != nil {
		t.Fatal(err)
	}

	err = <-served
	if err != nil {
		t.Errorf("serve error = %v, want a clean shutdown", err)
	}
}

func startLogged(t *testing.T, cfg config) (base string, stop func()) {
	t.Helper()
	ready := make(chan string, 1)
	logger := slog.New(slog.NewTextHandler(io.Discard, &slog.HandlerOptions{
		ReplaceAttr: func(_ []string, attr slog.Attr) slog.Attr {
			if attr.Key == "addr" {
				ready <- attr.Value.String()
			}

			return attr
		},
	}))
	ctx, cancel := context.WithCancel(t.Context())
	stopped := make(chan error, 1)
	go func() { stopped <- runLogged(ctx, "127.0.0.1:0", cfg, logger) }()

	select {
	case addr := <-ready:
		base = "http://" + addr
	case err := <-stopped:
		cancel()
		t.Fatalf("runLogged error = %v before it was ready", err)
	}

	return base, func() {
		t.Helper()
		cancel()
		err := <-stopped
		if err != nil {
			t.Errorf("runLogged error = %v, want a clean stop", err)
		}
	}
}

func startGame(t *testing.T, base string, cfg config) {
	t.Helper()
	status, body := callInternal(t, cfg, http.MethodPost, base+"/games", gameRequest(t))
	if status != http.StatusCreated {
		t.Fatalf("POST /games = %d %s, want 201", status, body)
	}

	var sockets []*websocket.Conn
	for _, name := range []string{"alice", "bob", "carol", "dave"} {
		ws, _, err := websocket.Dial(t.Context(), "ws"+strings.TrimPrefix(base, "http")+"/ws/game-0001", nil) //nolint:bodyclose // websocket.Dial closes the response body itself
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { _ = ws.CloseNow() })

		join, err := wire.Encode(wire.Map{
			{Key: wire.KeyEventType, Value: wire.Int(messaging.ClientJoinGame)},
			{Key: wire.KeyGameTicket, Value: wire.Str("ticket-" + name)},
		})
		if err != nil {
			t.Fatal(err)
		}

		err = ws.Write(t.Context(), websocket.MessageBinary, join)
		if err != nil {
			t.Fatal(err)
		}

		sockets = append(sockets, ws)
	}

	for _, ws := range sockets {
		awaitGameStarted(t, ws)
		go answerCloseHandshake(t.Context(), ws)
	}
}

func awaitGameStarted(t *testing.T, ws *websocket.Conn) {
	t.Helper()
	for {
		_, data, err := ws.Read(t.Context())
		if err != nil {
			t.Fatal(err)
		}

		message, err := wire.Decode(data)
		if err != nil {
			t.Fatal(err)
		}

		_, ofSession := message.Get(wire.KeySessionType)
		if event, _ := message.Get(wire.KeyEventType); !ofSession && event == wire.Int(wire.EventGameStarted) {
			return
		}
	}
}

func answerCloseHandshake(ctx context.Context, ws *websocket.Conn) {
	for {
		_, _, err := ws.Read(ctx)
		if err != nil {
			return
		}
	}
}

func callInternal(t *testing.T, cfg config, method, url string, body io.Reader) (status int, answer string) {
	t.Helper()
	request, err := http.NewRequestWithContext(t.Context(), method, url, body)
	if err != nil {
		t.Fatal(err)
	}

	request.Header.Set("Authorization", "Bearer "+cfg.internalSecret)

	response, err := (&http.Client{Timeout: 5 * time.Second}).Do(request)
	if err != nil {
		t.Fatal(err)
	}
	defer closeChecked(t, response.Body)

	content, err := io.ReadAll(response.Body)
	if err != nil {
		t.Fatal(err)
	}

	return response.StatusCode, string(content)
}

func testServer(t *testing.T) (*server.Server, config) {
	t.Helper()
	logger := slog.New(slog.DiscardHandler)
	cfg := config{
		capacity:       1,
		replayDir:      t.TempDir(),
		internalSecret: "internal-secret",
		socket:         server.DefaultSocketConfig(),
	}
	db, err := store.Open(t.Context(), filepath.Join(t.TempDir(), "games.db"), logger)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { closeChecked(t, db) })

	liveGames, err := store.OpenLiveGames(t.Context(), filepath.Join(t.TempDir(), "live.db"), logger)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { closeChecked(t, liveGames) })

	srv, _, err := newServer(t.Context(), cfg, db, liveGames, nil, logger)
	if err != nil {
		t.Fatal(err)
	}

	return srv, cfg
}

func gameRequest(t *testing.T) io.Reader {
	t.Helper()
	var players []map[string]string
	for _, name := range []string{"alice", "bob", "carol", "dave"} {
		players = append(players, map[string]string{"name": name, "user_id": "user-" + name, "game_ticket": "ticket-" + name})
	}

	body, err := json.Marshal(map[string]any{"game_id": "game-0001", "players": players})
	if err != nil {
		t.Fatal(err)
	}

	return strings.NewReader(string(body))
}

func unfinishedRows(t *testing.T, path string) int {
	t.Helper()
	conn, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatal(err)
	}
	defer closeChecked(t, conn)

	var count int
	err = conn.QueryRowContext(t.Context(), "SELECT COUNT(*) FROM played_games WHERE ended_at IS NULL").Scan(&count)
	if err != nil {
		t.Fatal(err)
	}

	return count
}

func closeChecked(t *testing.T, c io.Closer) {
	t.Helper()
	err := c.Close()
	if err != nil {
		t.Errorf("close: %v", err)
	}
}
