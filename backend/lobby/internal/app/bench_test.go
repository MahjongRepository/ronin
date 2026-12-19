package app_test

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"syscall"
	"testing"
	"time"

	"github.com/coder/websocket"

	"github.com/MahjongRepository/ronin/backend/internal/playerstats"
	"github.com/MahjongRepository/ronin/backend/lobby/internal/db"
	"github.com/MahjongRepository/ronin/backend/lobby/internal/lobbytest"
)

const (
	benchPlayers      = 200
	benchGames        = 2000
	benchTournaments  = 10
	benchSeats        = 4
	benchFeedWatchers = 20
)

func benchUserID(player int) string {
	return fmt.Sprintf("00000000-0000-4000-8000-%012d", player)
}

func benchUsername(player int) string {
	return fmt.Sprintf("player%03d", player)
}

func seedLobby(tb testing.TB, conn *sql.DB, viewerID, viewerName string) {
	tb.Helper()
	type seat struct{ id, name string }
	players := []seat{{viewerID, viewerName}}
	for i := 1; i < benchPlayers; i++ {
		players = append(players, seat{benchUserID(i), benchUsername(i)})
	}

	ctx := tb.Context()
	err := db.Write(ctx, conn, func(tx *sql.Tx) error {
		for i, p := range players {
			if i > 0 {
				_, err := tx.ExecContext(ctx, "INSERT INTO players (id, username, account_type) VALUES (?, ?, 'human')", p.id, p.name)
				if err != nil {
					return err
				}
			}

			stats, err := json.Marshal(benchStats(i))
			if err != nil {
				return err
			}

			for _, gameType := range [...]string{"hanchan", "tonpusen"} {
				_, err = tx.ExecContext(ctx, "INSERT INTO player_stats (user_id, game_type, data) VALUES (?, ?, ?)",
					p.id, gameType, string(stats))
				if err != nil {
					return err
				}
			}
		}

		for i := range benchTournaments {
			_, err := tx.ExecContext(ctx, "INSERT INTO tournaments (id, name, owner_user_id, created_at) VALUES (?, ?, ?, ?)",
				fmt.Sprintf("tournament-%d", i), fmt.Sprintf("Cup %d", i), viewerID, float64(i))
			if err != nil {
				return err
			}
		}

		firstStart := time.Date(2026, 1, 1, 12, 0, 0, 0, time.UTC)
		for i := range benchGames {
			startedAt := firstStart.Add(time.Duration(i) * time.Hour)
			endedAt := startedAt.Add(40 * time.Minute)
			standings := make([]map[string]any, benchSeats)
			for s := range standings {
				p := players[(i*7+s*(1+i%11))%len(players)]
				standings[s] = map[string]any{
					"name": p.name, "seat": s, "user_id": p.id, "score": 40000 - 10000*s, "final_score": 450 - 300*s, "place": s + 1,
				}
			}

			id := fmt.Sprintf("game-%d", i)
			data, err := json.Marshal(map[string]any{
				"game_id": id, "started_at": startedAt, "ended_at": endedAt, "end_reason": "completed",
				"game_type": "hanchan", "num_rounds_played": 9, "standings": standings, "final_score_unit": "tenths",
			})
			if err != nil {
				return err
			}

			_, err = tx.ExecContext(ctx,
				"INSERT INTO played_games (id, started_at, ended_at, end_reason, data) VALUES (?, ?, ?, 'completed', ?)",
				id, startedAt.Format(time.RFC3339Nano), endedAt.Format(time.RFC3339Nano), string(data))
			if err != nil {
				return err
			}
		}

		return nil
	})
	if err != nil {
		tb.Fatalf("seed the lobby: %v", err)
	}
}

func benchStats(player int) playerstats.Stats {
	yaku := map[int]int{}
	for id := range 25 {
		yaku[id] = 1 + (player+id)%20
	}

	return playerstats.Stats{
		Places: [4]int{9, 19, 15, 7}, FinalScoreTenths: 700, Negative: 3, Tobi: 3, Rounds: 508, WinsRiichi: 56,
		WinsOpen: 43, WinsDama: 9, Tsumo: 40, DealIns: 57, Riichi: 106, Called: 142, WinPoints: 633900, WinTurns: 1376,
		MaxDealerRepeats: 3, Yaku: yaku, ExhaustiveDraws: 92, TenpaiAtDraw: 41, DealInPoints: 287300, ScoreDelta: 60500,
		WinLimits: map[string]int{"none": 72, "mangan": 28, "haneman": 6, "baiman": 2}, WinHan: 363, DealerRounds: 121,
	}
}

func BenchmarkHandler_Pages(b *testing.B) {
	lobby := lobbytest.New(b, lobbytest.Options{})
	viewer := lobby.NewClient(b)
	viewer.Register("viewer", "viewer-password")
	seedLobby(b, lobby.DB, lobby.UserID(b, "viewer"), "viewer")
	handler := lobby.App.Handler()

	for _, page := range [...]struct{ name, path string }{
		{"shell", "/"},
		{"session", "/api/lobby/session"},
		{"rooms", "/api/lobby/rooms"},
		{"history_own", "/api/lobby/history"},
		{"history_all", "/api/lobby/history?scope=all"},
		{"history_search", "/api/lobby/history?scope=all&player=player01"},
		{"stats_own", "/api/lobby/stats"},
		{"stats_players", "/api/lobby/stats/players"},
		{"tournaments", "/api/lobby/tournaments"},
	} {
		b.Run(page.name, func(b *testing.B) {
			request := httptest.NewRequestWithContext(b.Context(), http.MethodGet, page.path, nil)
			for _, name := range [...]string{"session_id", "csrf_token"} {
				request.AddCookie(&http.Cookie{Name: name, Value: viewer.Cookie(name)})
			}

			for b.Loop() {
				answer := httptest.NewRecorder()
				handler.ServeHTTP(answer, request)
				if answer.Code != http.StatusOK {
					b.Fatalf("GET %s = %d %s, want 200", page.path, answer.Code, answer.Body)
				}
			}
		})
	}
}

func processCPU(tb testing.TB) time.Duration {
	tb.Helper()
	var usage syscall.Rusage
	err := syscall.Getrusage(syscall.RUSAGE_SELF, &usage)
	if err != nil {
		tb.Fatalf("getrusage: %v", err)
	}

	return time.Duration(usage.Utime.Nano() + usage.Stime.Nano())
}

func gameServerAcceptingEveryGame() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("POST /games", func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusCreated) })
	mux.HandleFunc("GET /games", func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write([]byte(`{"games":[],"playing_user_ids":[]}`))
	})
	return mux
}

func dialBrowserSocket(ctx context.Context, client *lobbytest.Client, url string) (*websocket.Conn, error) {
	ws, resp, err := websocket.Dial(ctx, url, &websocket.DialOptions{HTTPHeader: http.Header{
		"Origin": {lobbytest.AllowedOrigin},
		"Cookie": {"session_id=" + client.Cookie("session_id")},
	}})
	if resp != nil && resp.Body != nil {
		_ = resp.Body.Close()
	}

	return ws, err
}

func readUntil(ctx context.Context, ws *websocket.Conn, messageType string) error {
	for {
		_, data, err := ws.Read(ctx)
		if err != nil {
			return fmt.Errorf("wait for %s: %w", messageType, err)
		}

		var message struct {
			Type    string `json:"type"`
			Message string `json:"message"`
		}
		err = json.Unmarshal(data, &message)
		switch {
		case err != nil:
			return err
		case message.Type == messageType:
			return nil
		case message.Type == "error":
			return fmt.Errorf("wait for %s: the lobby answered %s", messageType, message.Message)
		}
	}
}

func startRoomGame(ctx context.Context, lobbyURL string, players []*lobbytest.Client) error {
	answer := players[0].PostJSON("/api/lobby/rooms", map[string]bool{"listed": true})
	var room struct {
		RoomID string `json:"room_id"`
	}
	err := json.Unmarshal([]byte(answer.Body), &room)
	if err != nil || answer.Status != http.StatusCreated {
		return fmt.Errorf("create a room: %d %s", answer.Status, answer.Body)
	}

	sockets := make([]*websocket.Conn, len(players))
	for i, player := range players {
		sockets[i], err = dialBrowserSocket(ctx, player, "ws"+lobbyURL[len("http"):]+"/ws/rooms/"+room.RoomID)
		if err != nil {
			return fmt.Errorf("join the room: %w", err)
		}
		defer func() { _ = sockets[i].CloseNow() }()

		err = readUntil(ctx, sockets[i], "room_joined")
		if err != nil {
			return err
		}
	}

	owner := sockets[0]
	for _, guest := range sockets[1:] {
		err = errors.Join(err, readUntil(ctx, owner, "player_joined"))
		err = errors.Join(err, guest.Write(ctx, websocket.MessageText, []byte(`{"type":"set_ready","ready":true}`)))
	}

	for range sockets[1:] {
		err = errors.Join(err, readUntil(ctx, owner, "player_ready_changed"))
	}

	err = errors.Join(err, owner.Write(ctx, websocket.MessageText, []byte(`{"type":"start_game","bots":{},"tsumogiri":0}`)))
	if err != nil {
		return err
	}

	for _, ws := range sockets {
		err = readUntil(ctx, ws, "game_starting")
		if err != nil {
			return err
		}

		_, _, err = ws.Read(ctx)
		if websocket.CloseStatus(err) != websocket.StatusNormalClosure {
			return fmt.Errorf("close after the game start: %w", err)
		}
	}

	return nil
}

func BenchmarkSocket_RoomToGameStart(b *testing.B) {
	lobby := lobbytest.New(b, lobbytest.Options{GameServer: gameServerAcceptingEveryGame()})
	players := make([]*lobbytest.Client, benchSeats)
	for i := range players {
		players[i] = lobby.NewClient(b)
		players[i].Register(benchUsername(i), "bench-password")
	}

	watcher := lobby.NewClient(b)
	watcher.Register("watcher", "bench-password")
	for range benchFeedWatchers {
		ws, err := dialBrowserSocket(b.Context(), watcher, "ws"+lobby.URL[len("http"):]+"/ws/lobby")
		if err != nil {
			b.Fatalf("watch the lobby feed: %v", err)
		}

		b.Cleanup(func() { _ = ws.CloseNow() })
		go func() {
			for {
				_, _, readErr := ws.Read(b.Context())
				if readErr != nil {
					return
				}
			}
		}()
	}

	tables := 0
	var cpu time.Duration
	for b.Loop() {
		tables++
		start := processCPU(b)
		err := startRoomGame(b.Context(), lobby.URL, players)
		cpu += processCPU(b) - start
		if err != nil {
			b.Fatalf("start table %d: %v", tables, err)
		}
	}

	b.ReportMetric(float64(cpu.Nanoseconds())/float64(tables), "cpu-ns/op")
}
