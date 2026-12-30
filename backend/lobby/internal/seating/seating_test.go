package seating_test

import (
	"encoding/json"
	"maps"
	"net/http"
	"sync"
	"testing"
	"time"

	"github.com/coder/websocket"
	"github.com/google/go-cmp/cmp"

	"github.com/MahjongRepository/ronin/backend/lobby/internal/gameserver"
	"github.com/MahjongRepository/ronin/backend/lobby/internal/lobbytest"
	"github.com/MahjongRepository/ronin/backend/lobby/internal/seating"
)

type createdGame struct {
	Authorization string
	Mode          string `json:"mode"`
	Players       []struct {
		Name       string `json:"name"`
		UserID     string `json:"user_id"`
		GameTicket string `json:"game_ticket"`
		Character  *int   `json:"character"`
	} `json:"players"`
	Bots                []string       `json:"bots"`
	TestPlay            bool           `json:"test_play"`
	Ranked              bool           `json:"ranked"`
	Turbo               bool           `json:"turbo"`
	TurnSeconds         *int           `json:"turn_seconds"`
	BankSeconds         *int           `json:"bank_seconds"`
	ObserveDelaySeconds *int           `json:"observe_delay_seconds"`
	Hints               *bool          `json:"hints"`
	Length              *string        `json:"length"`
	Rules               map[string]any `json:"rules"`
}

func standardRules() map[string]any {
	return map[string]any{
		"starting_score": float64(25000), "uma": "20/10", "oka": true, "tobi": true, "agariyame": true,
		"extra_round": true, "split_ties": false, "double_yakuman": true, "triple_ron_draw": false,
	}
}

func everyRuleChanged() map[string]any {
	return map[string]any{
		"starting_score": float64(30000), "uma": "30/10", "oka": false, "tobi": false, "agariyame": false,
		"extra_round": false, "split_ties": true, "double_yakuman": false, "triple_ron_draw": true,
	}
}

func tableOn(rules, settings map[string]any) map[string]any {
	table := maps.Clone(rules)
	maps.Copy(table, settings)
	return table
}

type fakeGameServer struct {
	mu               sync.Mutex
	playing          map[string]string
	blockLookup      chan struct{}
	lookupBegan      chan struct{}
	blockCreate      chan struct{}
	createBegan      chan struct{}
	nextCreateStatus int
	created          []createdGame
	botLevels        []string
}

func newFakeGameServer() *fakeGameServer {
	return &fakeGameServer{playing: map[string]string{}, botLevels: []string{}}
}

func (f *fakeGameServer) runBots(levels ...string) {
	f.mu.Lock()
	defer f.mu.Unlock()

	f.botLevels = append([]string{}, levels...)
}

func (f *fakeGameServer) setPlaying(userID, ticket string) {
	f.mu.Lock()
	defer f.mu.Unlock()

	f.playing[userID] = ticket
}

func (f *fakeGameServer) endGames() {
	f.mu.Lock()
	defer f.mu.Unlock()

	clear(f.playing)
}

func (f *fakeGameServer) blockNextLookup() (began, release chan struct{}) {
	f.mu.Lock()
	defer f.mu.Unlock()

	f.lookupBegan, f.blockLookup = make(chan struct{}), make(chan struct{})
	return f.lookupBegan, f.blockLookup
}

func (f *fakeGameServer) blockNextCreate() (began, release chan struct{}) {
	f.mu.Lock()
	defer f.mu.Unlock()

	f.createBegan, f.blockCreate = make(chan struct{}), make(chan struct{})
	return f.createBegan, f.blockCreate
}

func (f *fakeGameServer) handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /players/{user_id}", func(w http.ResponseWriter, r *http.Request) {
		f.mu.Lock()
		began, release := f.lookupBegan, f.blockLookup
		f.lookupBegan, f.blockLookup = nil, nil
		_, playing := f.playing[r.PathValue("user_id")]
		f.mu.Unlock()

		if began != nil {
			close(began)
			<-release
		}

		if playing && began == nil {
			w.WriteHeader(http.StatusOK)
			return
		}

		w.WriteHeader(http.StatusNotFound)
	})
	mux.HandleFunc("GET /players/{user_id}/game-session", func(w http.ResponseWriter, r *http.Request) {
		f.mu.Lock()
		ticket, playing := f.playing[r.PathValue("user_id")]
		f.mu.Unlock()

		if !playing {
			w.WriteHeader(http.StatusNotFound)
			return
		}

		_ = json.NewEncoder(w).Encode(map[string]any{"game_id": "game-live", "game_ticket": ticket, "seat_version": 3})
	})
	mux.HandleFunc("GET /games", func(w http.ResponseWriter, _ *http.Request) {
		f.mu.Lock()
		levels := f.botLevels
		f.mu.Unlock()

		_ = json.NewEncoder(w).Encode(map[string]any{"games": []any{}, "playing_user_ids": []any{}, "bot_levels": levels})
	})
	mux.HandleFunc("POST /games", func(w http.ResponseWriter, r *http.Request) {
		game := createdGame{Authorization: r.Header.Get("Authorization")}
		if err := json.NewDecoder(r.Body).Decode(&game); err != nil {
			w.WriteHeader(http.StatusBadRequest)
			return
		}

		f.mu.Lock()
		f.created = append(f.created, game)
		status := f.nextCreateStatus
		f.nextCreateStatus = 0
		began, release := f.createBegan, f.blockCreate
		f.createBegan, f.blockCreate = nil, nil
		f.mu.Unlock()

		if began != nil {
			close(began)
			<-release
		}

		if status != 0 {
			w.WriteHeader(status)
			_ = json.NewEncoder(w).Encode(map[string]string{"error": "refused"})
			return
		}

		for _, p := range game.Players {
			f.setPlaying(p.UserID, p.GameTicket)
		}

		lobbytest.AnswerCreated(w, game.Bots)
	})
	return mux
}

func standbyAs(t *testing.T, lobby *lobbytest.Lobby, apiKey, level string) *websocket.Conn {
	t.Helper()
	return dial(t, lobby.NewClient(t), level, http.Header{"X-Api-Key": {apiKey}})
}

func dial(t *testing.T, client *lobbytest.Client, level string, header http.Header) *websocket.Conn {
	t.Helper()
	ws, status := client.Dial("/ws/bots/standby?level="+level, header)
	if ws == nil {
		t.Fatalf("standby handshake = %d, want an upgrade", status)
	}

	return ws
}

func refusal(reason string) map[string]any {
	return map[string]any{"type": "error", "message": reason}
}

func standbyJoined() map[string]any {
	return map[string]any{"type": "standby_joined"}
}

func TestStandby_WhenBotsConnect_ShouldFollowTheStandbyContract(t *testing.T) {
	gameServer := newFakeGameServer()
	lobby := lobbytest.New(t, lobbytest.Options{GameServer: gameServer.handler()})
	botKey := lobby.CreateBot(t, "ai-standby")
	playingKey := lobby.CreateBot(t, "ai-playing")
	gameServer.setPlaying(lobby.UserID(t, "ai-playing"), "live-ticket")
	human := lobby.NewClient(t)
	human.Register("alice", "alice-password")

	_, status := human.Dial("/ws/bots/standby?level=medium", http.Header{"Origin": {"http://evil.example"}})
	if status != http.StatusForbidden {
		t.Errorf("cookie handshake from a foreign Origin = %d, want 403", status)
	}

	cases := []struct {
		name string
		ws   *websocket.Conn
		want map[string]any
	}{
		{"human", dial(t, human, "medium", http.Header{"Origin": {lobbytest.AllowedOrigin}}), refusal("bot_account_required")},
		{"missing level", standbyAs(t, lobby, botKey, ""), refusal("bot_level_invalid")},
		{"unknown level", standbyAs(t, lobby, botKey, "expert"), refusal("bot_level_invalid")},
		{"unknown mode", standbyAs(t, lobby, botKey, "medium&mode=tonpuu"), refusal("bot_mode_invalid")},
	}
	for _, tc := range cases {
		if diff := cmp.Diff(tc.want, lobbytest.ReadJSON(t, tc.ws)); diff != "" {
			t.Errorf("%s: refusal (-want +got):\n%s", tc.name, diff)
		}
		if code := lobbytest.ReadClose(t, tc.ws); code != 4000 {
			t.Errorf("%s: close = %d, want 4000", tc.name, code)
		}
	}

	first := standbyAs(t, lobby, botKey, "easy")
	if diff := cmp.Diff(standbyJoined(), lobbytest.ReadJSON(t, first)); diff != "" {
		t.Errorf("key handshake without Origin (-want +got):\n%s", diff)
	}

	second := standbyAs(t, lobby, botKey, "hard")
	if diff := cmp.Diff(standbyJoined(), lobbytest.ReadJSON(t, second)); diff != "" {
		t.Errorf("second connection (-want +got):\n%s", diff)
	}
	if diff := cmp.Diff(refusal("replaced_by_new_connection"), lobbytest.ReadJSON(t, first)); diff != "" {
		t.Errorf("replaced connection (-want +got):\n%s", diff)
	}
	if code := lobbytest.ReadClose(t, first); code != 4000 {
		t.Errorf("replaced connection close = %d, want 4000", code)
	}

	var level string
	err := lobby.DB.QueryRowContext(t.Context(), "SELECT bot_level FROM registered_accounts WHERE bot_level IS NOT NULL").Scan(&level)
	if err != nil || level != "hard" {
		t.Errorf("the bot's level for the game server = %q, %v; want the last declared, hard", level, err)
	}

	playing := standbyAs(t, lobby, playingKey, "medium")
	want := map[string]any{
		"type": "game_starting", "game_id": "game-live", "game_ticket": "live-ticket", "seat_version": float64(3),
		"ws_url": lobbyGameServerWSURL(lobby) + "/ws/game-live", "game_client_url": "/play",
	}
	if diff := cmp.Diff(want, lobbytest.ReadJSON(t, playing)); diff != "" {
		t.Errorf("playing bot's hand-back (-want +got):\n%s", diff)
	}
	if code := lobbytest.ReadClose(t, playing); code != websocket.StatusNormalClosure {
		t.Errorf("playing bot's close = %d, want 1000", code)
	}
}

func TestOccupancy_WhenAJoinLookupGoesStaleDuringAGameStart_ShouldNotAdmitTheLateJoin(t *testing.T) {
	gameServer := newFakeGameServer()
	lobby := lobbytest.New(t, lobbytest.Options{GameServer: gameServer.handler()})
	botKey := lobby.CreateBot(t, "ai-claimed")
	first := standbyAs(t, lobby, botKey, "medium")
	lobbytest.ReadJSON(t, first)

	began, release := gameServer.blockNextLookup()
	var releaseOnce sync.Once
	releaseLookup := func() { releaseOnce.Do(func() { close(release) }) }
	t.Cleanup(releaseLookup)
	late := standbyAs(t, lobby, botKey, "medium")
	select {
	case <-began:
	case <-time.After(5 * time.Second):
		t.Fatal("the late join's playing lookup never reached the game server")
	}

	seats := lobby.App.Seating()
	claimed := seats.ClaimBots(gameserver.FourPlayer, map[seating.BotLevel]int{seating.BotMedium: 1})
	if len(claimed) != 1 {
		t.Fatalf("claimed %d bots, want 1", len(claimed))
	}

	_, err := seats.StartGame(t.Context(), claimed, seating.StartOptions{Bots: []seating.BotLevel{seating.BotEasy, seating.BotEasy, seating.BotEasy}})
	if err != nil {
		t.Fatalf("start the game: %v", err)
	}

	seats.ReleaseBots(claimed)
	started := lobbytest.ReadJSON(t, first)
	releaseLookup()

	got := lobbytest.ReadJSON(t, late)
	want := map[string]any{
		"type": "game_starting", "game_id": "game-live", "game_ticket": started["game_ticket"], "seat_version": float64(3),
		"ws_url": lobbyGameServerWSURL(lobby) + "/ws/game-live", "game_client_url": "/play",
	}
	if diff := cmp.Diff(want, got); diff != "" {
		t.Errorf("late join (-want +got):\n%s", diff)
	}
}

func lobbyGameServerWSURL(lobby *lobbytest.Lobby) string {
	return "ws" + lobby.GameServer.URL[len("http"):]
}
