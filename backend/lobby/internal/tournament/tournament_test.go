package tournament_test

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"net/http"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/coder/websocket"
	"github.com/coder/websocket/wsjson"
	"github.com/google/go-cmp/cmp"
	"github.com/google/go-cmp/cmp/cmpopts"

	"github.com/MahjongRepository/ronin/backend/lobby/internal/lobbytest"
	"github.com/MahjongRepository/ronin/backend/lobby/internal/tournament"
)

var browserOrigin = http.Header{"Origin": {lobbytest.AllowedOrigin}}

type createdGame struct {
	GameID  string `json:"game_id"`
	Players []struct {
		Name       string `json:"name"`
		UserID     string `json:"user_id"`
		GameTicket string `json:"game_ticket"`
	} `json:"players"`
	Bots       []string `json:"bots"`
	BotWinds   []int    `json:"bot_winds"`
	FixedSeats bool     `json:"fixed_seats"`
	tableOptions
}

type tableOptions struct {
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

func standardRulesBut(changed map[string]any) map[string]any {
	rules := standardRules()
	maps.Copy(rules, changed)
	return rules
}

type fakeGameServer struct {
	mu          sync.Mutex
	created     []createdGame
	withdrawn   []string
	seatsHidden bool
	seatsFail   bool
	onCreate    func()
	busyUserID  string
	isFull      bool
	botLevels   []string
}

func (f *fakeGameServer) handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /players/{user_id}", func(w http.ResponseWriter, r *http.Request) {
		if r.PathValue("user_id") == f.busyUserID {
			w.WriteHeader(http.StatusOK)
			return
		}

		w.WriteHeader(http.StatusNotFound)
	})
	mux.HandleFunc("GET /players/{user_id}/game-session", func(w http.ResponseWriter, r *http.Request) {
		if f.failsSeats() {
			w.WriteHeader(http.StatusServiceUnavailable)
			return
		}

		seat, ok := f.latestSeat(r.PathValue("user_id"))
		if !ok {
			w.WriteHeader(http.StatusNotFound)
			return
		}

		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(seat)
	})
	mux.HandleFunc("POST /games", func(w http.ResponseWriter, r *http.Request) {
		if f.isFull {
			w.WriteHeader(http.StatusServiceUnavailable)
			return
		}

		var game createdGame
		if err := json.NewDecoder(r.Body).Decode(&game); err != nil {
			w.WriteHeader(http.StatusBadRequest)
			return
		}

		f.mu.Lock()
		f.created = append(f.created, game)
		f.mu.Unlock()
		if f.onCreate != nil {
			f.onCreate()
		}

		lobbytest.AnswerCreated(w, game.Bots)
	})
	mux.HandleFunc("DELETE /games/{game_id}", func(w http.ResponseWriter, r *http.Request) {
		f.mu.Lock()
		f.withdrawn = append(f.withdrawn, r.PathValue("game_id"))
		f.mu.Unlock()
		w.WriteHeader(http.StatusNoContent)
	})
	mux.HandleFunc("GET /games", func(w http.ResponseWriter, _ *http.Request) {
		if f.botLevels == nil {
			w.WriteHeader(http.StatusServiceUnavailable)
			return
		}

		_ = json.NewEncoder(w).Encode(map[string]any{"games": []any{}, "playing_user_ids": []any{}, "bot_levels": f.botLevels})
	})
	return mux
}

func (f *fakeGameServer) latestSeat(userID string) (map[string]any, bool) {
	f.mu.Lock()
	defer f.mu.Unlock()

	for i := len(f.created) - 1; i >= 0 && !f.seatsHidden; i-- {
		for _, p := range f.created[i].Players {
			if p.UserID == userID {
				return map[string]any{"game_id": f.created[i].GameID, "game_ticket": p.GameTicket, "seat_version": 2}, true
			}
		}
	}

	return nil, false
}

func (f *fakeGameServer) hideSeats(hidden bool) {
	f.mu.Lock()
	defer f.mu.Unlock()

	f.seatsHidden = hidden
}

func (f *fakeGameServer) failSeats(fails bool) {
	f.mu.Lock()
	defer f.mu.Unlock()

	f.seatsFail = fails
}

func (f *fakeGameServer) failsSeats() bool {
	f.mu.Lock()
	defer f.mu.Unlock()

	return f.seatsFail
}

func (f *fakeGameServer) creations() []createdGame {
	f.mu.Lock()
	defer f.mu.Unlock()

	return append([]createdGame(nil), f.created...)
}

func (f *fakeGameServer) withdrawals() []string {
	f.mu.Lock()
	defer f.mu.Unlock()

	return slices.Clone(f.withdrawn)
}

func signedIn(t *testing.T, lobby *lobbytest.Lobby, username string) *lobbytest.Client {
	t.Helper()
	client := lobby.NewClient(t)
	client.Register(username, username+"-password")
	return client
}

func apiToken(t *testing.T, client *lobbytest.Client) string {
	t.Helper()
	answer := client.PostJSON("/api/lobby/api-token", map[string]any{})
	token, _ := answer.JSON(t)["token"].(string)
	if answer.Status != http.StatusCreated || token == "" {
		t.Fatalf("issue an API token = %d %s, want 201 with a token", answer.Status, answer.Body)
	}

	return token
}

func newTournament(t *testing.T, lobby *lobbytest.Lobby) string {
	t.Helper()
	id, err := tournament.Create(t.Context(), lobby.DB, lobby.UserID(t, "owner"), "Spring Cup")
	if err != nil {
		t.Fatal(err)
	}

	return id
}

func readMessageOfType(t *testing.T, ws *websocket.Conn, messageType string) map[string]any {
	t.Helper()
	for {
		message := lobbytest.ReadJSON(t, ws)
		if message["type"] == messageType {
			return message
		}
	}
}

func goOnline(t *testing.T, lobby *lobbytest.Lobby, tournamentID string, usernames ...string) {
	t.Helper()
	for _, name := range usernames {
		ws, status := signedIn(t, lobby, name).Dial("/ws/tournaments/"+tournamentID, browserOrigin)
		if ws == nil {
			t.Fatalf("%s's tournament page handshake = %d, want an upgrade", name, status)
		}

		readMessageOfType(t, ws, "joined")
	}
}

func startTables(t *testing.T, lobby *lobbytest.Lobby, tournamentID string, header http.Header, body any) lobbytest.Response {
	t.Helper()
	encoded, err := json.Marshal(body)
	if err != nil {
		t.Fatal(err)
	}

	return lobby.NewClient(t).Do(http.MethodPost, "/api/tournaments/"+tournamentID+"/games", header, encoded)
}

func TestTournamentAPI_WhenUnauthorizedOrABatchIsInvalid_ShouldDiscloseNothingAndStartNoGame(t *testing.T) {
	gameServer := &fakeGameServer{}
	lobby := lobbytest.New(t, lobbytest.Options{GameServer: gameServer.handler()})
	owner := signedIn(t, lobby, "owner")
	ownerKey := http.Header{"X-Api-Key": {apiToken(t, owner)}}
	foreignKey := http.Header{"X-Api-Key": {apiToken(t, signedIn(t, lobby, "mallory"))}}
	tournamentID := newTournament(t, lobby)
	goOnline(t, lobby, tournamentID, "alice", "bob", "carol", "dave")
	table := []string{"alice", "bob", "carol", "dave"}

	unauthorized := `{"error":"API key required"}`
	notFound := `{"error":"tournament_not_found"}`
	cases := []struct {
		name   string
		client *lobbytest.Client
		header http.Header
		want   string
	}{
		{"no key", lobby.NewClient(t), nil, unauthorized},
		{"the owner's session cookie", owner, nil, unauthorized},
		{"another account's key", lobby.NewClient(t), foreignKey, notFound},
	}
	for _, tc := range cases {
		snapshot := tc.client.Get("/api/tournaments/"+tournamentID, tc.header)
		start := tc.client.Do(http.MethodPost, "/api/tournaments/"+tournamentID+"/games", tc.header,
			[]byte(`{"games":[["alice","bob","carol","dave"]]}`))
		for route, got := range map[string]lobbytest.Response{"snapshot": snapshot, "start": start} {
			if got.Body != tc.want {
				t.Errorf("%s: %s answered %d %s, want %s", tc.name, route, got.Status, got.Body, tc.want)
			}
		}
	}

	batches := map[string]any{
		"a table of three":  map[string]any{"games": [][]string{table, {"alice", "bob", "carol"}}},
		"a repeated name":   map[string]any{"games": [][]string{table, {"alice", "bob", "carol", "ALICE"}}},
		"an unknown key":    map[string]any{"games": [][]string{table}, "seats": "shuffled"},
		"tables and a draw": map[string]any{"games": [][]string{table}, "seating": "swiss", "players": table},
		"players undrawn":   map[string]any{"players": table},
		"a manual seating":  map[string]any{"seating": "manual", "players": table},
		"tables and bots":   map[string]any{"games": [][]string{table}, "bots": "easy"},
	}
	for name, batch := range batches {
		answer := startTables(t, lobby, tournamentID, ownerKey, batch)
		if answer.Status != http.StatusBadRequest {
			t.Errorf("%s: start answered %d %s, want 400", name, answer.Status, answer.Body)
		}
	}

	if created := gameServer.creations(); len(created) != 0 {
		t.Errorf("game server got %d creations, want none", len(created))
	}
}

func TestTournamentGame_WhenStartedThroughTheAPI_ShouldPublishStartedThenEndedOnce(t *testing.T) {
	gameServer := &fakeGameServer{}
	lobby := lobbytest.New(t, lobbytest.Options{GameServer: gameServer.handler()})
	owner := signedIn(t, lobby, "owner")
	ownerKey := http.Header{"X-Api-Key": {apiToken(t, owner)}}
	tournamentID := newTournament(t, lobby)
	events, status := lobby.NewClient(t).Dial("/ws/tournaments/"+tournamentID+"/events", ownerKey)
	if events == nil {
		t.Fatalf("events handshake = %d, want an upgrade", status)
	}

	readMessageOfType(t, events, "presence")
	tables := [][]string{{"dave", "alice", "carol", "bob"}, {"erin", "heidi", "frank", "grace"}}
	goOnline(t, lobby, tournamentID, "alice", "bob", "carol", "dave", "erin", "frank", "grace", "heidi")

	answer := startTables(t, lobby, tournamentID, ownerKey, map[string]any{"games": tables})
	var started struct {
		Results []struct {
			GameID  string   `json:"game_id"`
			Players []string `json:"players"`
		} `json:"results"`
	}
	if err := json.Unmarshal([]byte(answer.Body), &started); err != nil || answer.Status != http.StatusOK || len(started.Results) != len(tables) {
		t.Fatalf("start answered %d %s, want 200 with a result per table", answer.Status, answer.Body)
	}

	for i, result := range started.Results {
		if diff := cmp.Diff(tables[i], result.Players); diff != "" || result.GameID == "" {
			t.Errorf("table %d result %+v, want a game of the submitted seats (-want +got):\n%s", i, result, diff)
		}

		event := readMessageOfType(t, events, "game_started")
		want := map[string]any{"type": "game_started", "game_id": result.GameID, "game_type": "hanchan", "players": toAny(tables[i])}
		if diff := cmp.Diff(want, event); diff != "" {
			t.Errorf("game_started of table %d (-want +got):\n%s", i, diff)
		}
	}

	creations := gameServer.creations()
	if len(creations) != len(tables) {
		t.Fatalf("game server got %d creations, want one per table (%d)", len(creations), len(tables))
	}

	for i, created := range creations {
		names := make([]string, len(created.Players))
		for j, p := range created.Players {
			names[j] = p.Name
		}
		if diff := cmp.Diff(tables[i], names); diff != "" || !created.FixedSeats || len(created.Bots) != 0 {
			t.Errorf("creation %d %+v, want the submitted seats fixed with no bots (-want +got):\n%s", i, created, diff)
		}

		standard := tableOptions{TurnSeconds: new(5), BankSeconds: new(20), ObserveDelaySeconds: new(300), Hints: new(true), Length: new("hanchan"), Rules: standardRules()}
		if diff := cmp.Diff(standard, created.tableOptions); diff != "" {
			t.Errorf("settings of creation %d in a tournament that never set any (-want +got):\n%s", i, diff)
		}
	}

	endedAt := time.Date(2026, 12, 18, 10, 0, 0, 250_000_000, time.UTC)
	standings := []map[string]any{
		{"name": "carol", "seat": 2, "user_id": lobby.UserID(t, "carol"), "score": 41000, "final_score": 510, "place": 1},
		{"name": "dave", "seat": 0, "user_id": lobby.UserID(t, "dave"), "score": 28000, "final_score": 80, "place": 2},
		{"name": "bob", "seat": 3, "user_id": lobby.UserID(t, "bob"), "score": 19000, "final_score": -210, "place": 3},
		{"name": "alice", "seat": 1, "user_id": lobby.UserID(t, "alice"), "score": 12000, "final_score": -380, "place": 4},
	}
	data, err := json.Marshal(map[string]any{"game_id": started.Results[0].GameID, "started_at": "2026-12-18T09:00:00Z", "standings": standings})
	if err != nil {
		t.Fatal(err)
	}

	lobby.Exec(t, "INSERT INTO played_games (id, started_at, ended_at, end_reason, data) VALUES (?, ?, ?, ?, ?)",
		started.Results[0].GameID, "2026-12-18T09:00:00+00:00", "2026-12-18T10:00:00.250000+00:00", "completed", string(data))

	if err = lobby.App.Tournaments().PollOnce(t.Context()); err != nil {
		t.Fatalf("first poll pass: %v", err)
	}

	result := make([]any, len(standings))
	for i, s := range standings {
		public := map[string]any{}
		for key, value := range s {
			if key != "user_id" {
				public[key] = toNumber(value)
			}
		}
		result[i] = public
	}
	want := map[string]any{
		"type": "game_ended", "game_id": started.Results[0].GameID, "players": toAny(tables[0]),
		"ended_at": float64(endedAt.UnixMicro()) / 1e6, "end_reason": "completed", "result": result,
	}
	if diff := cmp.Diff(want, readMessageOfType(t, events, "game_ended")); diff != "" {
		t.Errorf("game_ended (-want +got):\n%s", diff)
	}

	if err = lobby.App.Tournaments().PollOnce(t.Context()); err != nil {
		t.Fatalf("second poll pass: %v", err)
	}

	history, _ := readMessageOfType(t, openPage(t, lobby, tournamentID, "owner"), "history")["messages"].([]any)
	wantHistory := []any{
		map[string]any{"type": "notice", "notice": "game_started", "players": toAny(tables[0])},
		map[string]any{"type": "notice", "notice": "game_started", "players": toAny(tables[1])},
		map[string]any{
			"type": "notice", "notice": "game_ended", "players": toAny(tables[0]), "end_reason": "completed", "result": result,
		},
	}
	withoutTime := cmpopts.IgnoreMapEntries(func(key string, _ any) bool { return key == "time" })
	if diff := cmp.Diff(wantHistory, history, withoutTime); diff != "" {
		t.Errorf("chat a later visitor is sent (-want +got):\n%s", diff)
	}

	if finished := owner.PostJSON("/api/lobby/tournaments/"+tournamentID+"/finish", map[string]any{}); finished.Status != http.StatusOK {
		t.Fatalf("finish answered %d %s, want 200", finished.Status, finished.Body)
	}

	for _, message := range readUntilClose(t, events) {
		if message["type"] == "game_ended" {
			t.Errorf("a second game_ended %v after the game had ended", message)
		}
	}
}

func TestTournamentGame_WhenItCannotBeRecorded_ShouldWithdrawItAndKeepThePlayersOnThePage(t *testing.T) {
	for statement, wantError := range map[string]string{
		"DELETE FROM tournaments":                "tournament_not_found",
		"UPDATE tournaments SET finished_at = 1": "tournament_finished",
		"CREATE TRIGGER fail_insert BEFORE INSERT ON tournament_games BEGIN SELECT RAISE(ABORT, 'disk full'); END": "internal_error",
	} {
		t.Run(wantError, func(t *testing.T) {
			gameServer := &fakeGameServer{}
			lobby := lobbytest.New(t, lobbytest.Options{GameServer: gameServer.handler()})
			owner := signedIn(t, lobby, "owner")
			key := http.Header{"X-API-Key": {apiToken(t, owner)}}
			tournamentID := newTournament(t, lobby)
			players := []string{"alice", "bob", "carol", "dave"}
			goOnline(t, lobby, tournamentID, players...)
			page := openPage(t, lobby, tournamentID, "alice")
			statements := make(chan error, 1)
			gameServer.onCreate = func() {
				statements <- lobby.DB.Write(t.Context(), func(tx *sql.Tx) error {
					_, err := tx.ExecContext(t.Context(), statement)
					return err
				})
			}

			answer := startTables(t, lobby, tournamentID, key, map[string]any{"games": [][]string{players}})
			err := <-statements
			if err != nil {
				t.Fatal(err)
			}

			want := `{"results":[{"error":"` + wantError + `"}]}`
			if answer.Status != http.StatusOK || answer.Body != want {
				t.Errorf("start answered %d %s, want 200 %s", answer.Status, answer.Body, want)
			}

			created, withdrawn := gameServer.creations(), gameServer.withdrawals()
			if len(created) != 1 || !slices.Equal(withdrawn, []string{created[0].GameID}) {
				t.Errorf("created %v, withdrawn %v; want the one game withdrawn", created, withdrawn)
			}

			var games int
			err = lobby.DB.QueryRowContext(t.Context(), "SELECT count(*) FROM tournament_games").Scan(&games)
			if err != nil || games != 0 {
				t.Errorf("tournament games = %d, %v; want none", games, err)
			}

			pingErr := page.Write(t.Context(), websocket.MessageText, []byte(`{"type":"ping"}`))
			if pingErr != nil {
				t.Fatal(pingErr)
			}

			for message := lobbytest.ReadJSON(t, page); message["type"] != "pong"; message = lobbytest.ReadJSON(t, page) {
				if message["type"] == "game_starting" {
					t.Fatalf("a player was sent to the withdrawn game: %v", message)
				}
			}
		})
	}
}

func TestTournamentPage_WhenAPlayerOfALiveGameReconnects_ShouldHandBackTheLiveGameNotAStaleOne(t *testing.T) {
	gameServer := &fakeGameServer{}
	lobby := lobbytest.New(t, lobbytest.Options{GameServer: gameServer.handler()})
	ownerKey := http.Header{"X-Api-Key": {apiToken(t, signedIn(t, lobby, "owner"))}}
	tournamentID := newTournament(t, lobby)
	table := map[string]any{"games": [][]string{{"alice", "bob", "carol", "dave"}}}
	gameServer.hideSeats(true)
	goOnline(t, lobby, tournamentID, "alice", "bob", "carol", "dave")
	for round := range 2 {
		if round > 0 {
			for _, name := range []string{"alice", "bob", "carol", "dave"} {
				readMessageOfType(t, openPage(t, lobby, tournamentID, name), "joined")
			}
		}

		if answer := startTables(t, lobby, tournamentID, ownerKey, table); answer.Status != http.StatusOK {
			t.Fatalf("start %d answered %d %s, want 200", round, answer.Status, answer.Body)
		}
	}

	created := gameServer.creations()
	if len(created) != 2 {
		t.Fatalf("game server got %d creations, want 2", len(created))
	}

	live := created[1]
	gameServer.hideSeats(false)
	page := openPage(t, lobby, tournamentID, "alice")
	handoff := readMessageOfType(t, page, "game_starting")
	if handoff["game_id"] != live.GameID || handoff["game_ticket"] != live.Players[0].GameTicket || handoff["seat_version"] != float64(2) {
		t.Errorf("handoff %v, want alice's seat in the live game %s at seat version 2", handoff, live.GameID)
	}

	if code := lobbytest.ReadClose(t, page); code != websocket.StatusNormalClosure {
		t.Errorf("page closed with %d after the handoff, want %d", code, websocket.StatusNormalClosure)
	}
}

func TestTournamentPage_WhenAPlayersLiveGameIsAnotherTournaments_ShouldKeepThePage(t *testing.T) {
	gameServer := &fakeGameServer{}
	lobby := lobbytest.New(t, lobbytest.Options{GameServer: gameServer.handler()})
	owner := signedIn(t, lobby, "owner")
	ownerKey := http.Header{"X-Api-Key": {apiToken(t, owner)}}
	cup, league := newTournament(t, lobby), newTournament(t, lobby)
	changeSettings(t, owner, cup, map[string]any{"players_can_chat": true})
	players := []string{"alice", "bob", "carol", "dave"}
	table := map[string]any{"games": [][]string{players}}
	gameServer.hideSeats(true)
	goOnline(t, lobby, cup, players...)
	if answer := startTables(t, lobby, cup, ownerKey, table); answer.Status != http.StatusOK {
		t.Fatalf("cup start answered %d %s, want 200", answer.Status, answer.Body)
	}

	for _, name := range players {
		readMessageOfType(t, openPage(t, lobby, league, name), "joined")
	}

	if answer := startTables(t, lobby, league, ownerKey, table); answer.Status != http.StatusOK {
		t.Fatalf("league start answered %d %s, want 200", answer.Status, answer.Body)
	}

	gameServer.hideSeats(false)
	page := openPage(t, lobby, cup, "alice")
	readMessageOfType(t, page, "joined")
	if err := wsjson.Write(t.Context(), page, map[string]any{"type": "chat", "text": "still here"}); err != nil {
		t.Fatal(err)
	}

	for {
		message := lobbytest.ReadJSON(t, page)
		if message["type"] == "game_starting" {
			t.Fatalf("the cup page handed alice %v, the league's game", message)
		}

		if message["type"] == "chat" {
			break
		}
	}
}

func TestTournamentPage_WhenAPageLeftBehindComesBack_ShouldLeaveThePlaceToTheNewerPage(t *testing.T) {
	gameServer := &fakeGameServer{}
	lobby := lobbytest.New(t, lobbytest.Options{GameServer: gameServer.handler()})
	ownerKey := http.Header{"X-Api-Key": {apiToken(t, signedIn(t, lobby, "owner"))}}
	tournamentID := newTournament(t, lobby)
	goOnline(t, lobby, tournamentID, "alice", "bob", "carol", "dave")
	alice := lobby.NewClient(t)
	alice.Login("alice", "alice-password")
	open := func(page string) *websocket.Conn {
		t.Helper()
		ws, status := alice.Dial("/ws/tournaments/"+tournamentID+"?page="+page, browserOrigin)
		if ws == nil {
			t.Fatalf("tournament page handshake = %d, want an upgrade", status)
		}

		return ws
	}
	expectLeftBehind := func(when string) {
		t.Helper()
		if got := lobbytest.ReadJSON(t, open("phone&returning"))["message"]; got != "replaced_by_new_connection" {
			t.Errorf("%s: the old page was told %v, want replaced_by_new_connection", when, got)
		}
	}

	readMessageOfType(t, open("phone"), "joined")
	readMessageOfType(t, open("laptop"), "joined")
	expectLeftBehind("online")
	if err := open("laptop&returning").Close(websocket.StatusNormalClosure, ""); err != nil {
		t.Fatal(err)
	}
	expectLeftBehind("while the newer page is offline")
	laptop := open("laptop&returning")
	readMessageOfType(t, laptop, "joined")

	table := map[string]any{"games": [][]string{{"alice", "bob", "carol", "dave"}}}
	if answer := startTables(t, lobby, tournamentID, ownerKey, table); answer.Status != http.StatusOK {
		t.Fatalf("start answered %d %s, want 200", answer.Status, answer.Body)
	}
	readMessageOfType(t, laptop, "game_starting")
	expectLeftBehind("in the game")
	readMessageOfType(t, open("laptop&returning"), "game_starting")
}

func TestTournamentPage_WhenOpenedDuringItsTablesStart_ShouldGetTheGameOnItsRetries(t *testing.T) {
	gameServer := &fakeGameServer{}
	lobby := lobbytest.New(t, lobbytest.Options{GameServer: gameServer.handler()})
	ownerKey := http.Header{"X-Api-Key": {apiToken(t, signedIn(t, lobby, "owner"))}}
	tournamentID := newTournament(t, lobby)
	goOnline(t, lobby, tournamentID, "alice", "bob", "carol", "dave")
	alice := lobby.NewClient(t)
	alice.Login("alice", "alice-password")
	open := func(page string) *websocket.Conn {
		ws, _ := alice.Dial("/ws/tournaments/"+tournamentID+"?page="+page, browserOrigin)
		return ws
	}

	var reloaded *websocket.Conn
	gameServer.onCreate = func() {
		reloaded = open("reloaded")
		lobbytest.ReadJSON(t, reloaded)
		lobbytest.ReadJSON(t, reloaded)
	}
	table := map[string]any{"games": [][]string{{"alice", "bob", "carol", "dave"}}}
	if answer := startTables(t, lobby, tournamentID, ownerKey, table); answer.Status != http.StatusOK {
		t.Fatalf("start answered %d %s, want 200", answer.Status, answer.Body)
	}

	gameServer.failSeats(true)
	expectRetry := func(ws *websocket.Conn) {
		t.Helper()
		if code := readCloseCode(t, ws); code != websocket.StatusTryAgainLater {
			t.Fatalf("page closed with %d, want %d to be retried", code, websocket.StatusTryAgainLater)
		}
	}
	expectRetry(reloaded)
	expectRetry(open("reloaded&returning"))
	expectRetry(open("by-hand"))
	gameServer.failSeats(false)
	readMessageOfType(t, open("by-hand&returning"), "game_starting")
}

func readCloseCode(t *testing.T, ws *websocket.Conn) websocket.StatusCode {
	t.Helper()
	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	defer cancel()

	for {
		if _, _, err := ws.Read(ctx); err != nil {
			return websocket.CloseStatus(err)
		}
	}
}

func changeSettings(t *testing.T, client *lobbytest.Client, tournamentID string, change map[string]any) lobbytest.Response {
	t.Helper()
	return client.PostJSON("/api/lobby/tournaments/"+tournamentID+"/settings", change)
}

func TestCreateTournament_WhenAnAccountOrAGuestAsks_ShouldMakeOnlyTheAccountAnOwner(t *testing.T) {
	lobby := lobbytest.New(t, lobbytest.Options{})
	alice, guest := signedIn(t, lobby, "alice"), lobby.NewClient(t)
	guest.LoginAsGuest()
	name := map[string]any{"name": "Spring Cup"}

	created := alice.PostJSON("/api/lobby/tournaments", name)
	if created.Status != http.StatusCreated {
		t.Fatalf("an account's create answered %d %s, want 201", created.Status, created.Body)
	}

	id, _ := created.JSON(t)["tournament_id"].(string)
	if page := alice.Get("/api/lobby/tournaments/"+id, nil).JSON(t); page["is_owner"] != true {
		t.Errorf("the creator's page %v, want is_owner", page)
	}

	if refused := guest.PostJSON("/api/lobby/tournaments", name); refused.Status != http.StatusForbidden {
		t.Errorf("a guest's create answered %d %s, want 403", refused.Status, refused.Body)
	}
}

func currentGame(t *testing.T, joined map[string]any) map[string]any {
	t.Helper()
	games, _ := joined["games"].([]any)
	if len(games) != 1 {
		t.Fatalf("current games %v, want the one started", games)
	}

	live, _ := games[0].(map[string]any)
	return live
}

func TestTournamentSettings_WhenTheOwnerChangesSome_ShouldReachThePlayersAndEveryLaterGame(t *testing.T) {
	gameServer := &fakeGameServer{}
	options := lobbytest.Options{GameServer: gameServer.handler(), DatabasePath: filepath.Join(t.TempDir(), "lobby.db")}
	lobby := lobbytest.New(t, options)
	owner := signedIn(t, lobby, "owner")
	ownerKey := http.Header{"X-Api-Key": {apiToken(t, owner)}}
	tournamentID := newTournament(t, lobby)
	storedBeforeTheOtherSettingsExisted := `{"hints":false}`
	lobby.Exec(t, "UPDATE tournaments SET table_settings = ? WHERE id = ?",
		storedBeforeTheOtherSettingsExisted, tournamentID)

	players := []string{"alice", "bob", "carol", "dave"}
	goOnline(t, lobby, tournamentID, players...)
	guest := openPage(t, lobby, tournamentID, "alice")
	storedSettings, _ := readMessageOfType(t, guest, "joined")["settings"].(map[string]any)
	if diff := cmp.Diff(standardRulesBut(map[string]any{
		"timer": "5+20", "live_delay_minutes": float64(5), "hints": false, "length": "hanchan",
	}), storedSettings["table"]); diff != "" {
		t.Errorf("settings stored before the others existed (-want +got):\n%s", diff)
	}

	stranger := signedIn(t, lobby, "mallory")

	refused := changeSettings(t, stranger, tournamentID, map[string]any{"table": map[string]any{"timer": "60+0"}})
	if refused.Status != http.StatusNotFound {
		t.Errorf("another user's change answered %d %s, want 404", refused.Status, refused.Body)
	}

	for _, score := range []int{9900, 28050, 100100} {
		answer := changeSettings(t, owner, tournamentID, map[string]any{"table": map[string]any{"starting_score": score}})
		if answer.Status != http.StatusBadRequest {
			t.Errorf("a start of %d points answered %d %s, want 400", score, answer.Status, answer.Body)
		}
	}

	changed := changeSettings(t, owner, tournamentID, map[string]any{"table": map[string]any{"timer": "turbo", "live_delay_minutes": 0, "length": "tonpusen", "starting_score": 28000, "tobi": false}})
	want := map[string]any{
		"name": "Spring Cup", "players_can_chat": false, "starts_at": nil,
		"description": map[string]any{"en": "", "ja": "", "ru": ""},
		"table": standardRulesBut(map[string]any{
			"timer": "turbo", "live_delay_minutes": float64(0), "hints": false, "length": "tonpusen", "starting_score": float64(28000), "tobi": false,
		}),
	}
	if diff := cmp.Diff(want, changed.JSON(t)["settings"]); diff != "" {
		t.Errorf("settings the owner is answered (-want +got):\n%s", diff)
	}

	if diff := cmp.Diff(want, readMessageOfType(t, guest, "settings_changed")["settings"]); diff != "" {
		t.Errorf("settings a player on the page is told (-want +got):\n%s", diff)
	}

	page := openPage(t, lobby, tournamentID, "owner")
	if diff := cmp.Diff(want, readMessageOfType(t, page, "joined")["settings"]); diff != "" {
		t.Errorf("settings a later join is told (-want +got):\n%s", diff)
	}

	answer := startTables(t, lobby, tournamentID, ownerKey, map[string]any{"games": [][]string{players}})
	created := gameServer.creations()
	if len(created) != 1 {
		t.Fatalf("start answered %s with %d creations, want 1", answer.Body, len(created))
	}

	sent := tableOptions{Turbo: true, ObserveDelaySeconds: new(0), Hints: new(false), Length: new("tonpusen"), Rules: standardRulesBut(map[string]any{"starting_score": float64(28000), "tobi": false})}
	if diff := cmp.Diff(sent, created[0].tableOptions); diff != "" {
		t.Errorf("settings sent to the game server (-want +got):\n%s", diff)
	}

	if started := readMessageOfType(t, page, "game_started"); started["observe_delay_seconds"] != float64(0) || started["game_type"] != "tonpusen" || started["turbo"] != true {
		t.Errorf("a turbo tonpusen spectators watch live was announced as %v, want observe_delay_seconds 0, turbo and its game_type", started)
	}

	changeSettings(t, owner, tournamentID, map[string]any{"table": map[string]any{"timer": "5+20", "live_delay_minutes": 5}})
	restarted := lobbytest.New(t, options)
	for name, serving := range map[string]*lobbytest.Lobby{"running": lobby, "restarted": restarted} {
		joined := readMessageOfType(t, openPage(t, serving, tournamentID, "owner"), "joined")
		if live := currentGame(t, joined); live["observe_delay_seconds"] != float64(0) || live["turbo"] != true {
			t.Errorf("the %s lobby lists the game as %v after the tournament's settings changed, want its own turbo without a delay", name, live)
		}
	}
}

func TestTournamentStart_WhenTheOwnerAnnouncesOne_ShouldReachTheListAndThePageAndBeTakenAway(t *testing.T) {
	const startsAt = 1_900_000_000
	lobby := lobbytest.New(t, lobbytest.Options{})
	owner := signedIn(t, lobby, "owner")
	body := map[string]any{"name": "Spring Cup", "starts_at": startsAt}
	id, _ := owner.PostJSON("/api/lobby/tournaments", body).JSON(t)["tournament_id"].(string)
	listedStart := func() any {
		t.Helper()
		rows, _ := owner.Get("/api/lobby/tournaments", nil).JSON(t)["own"].([]any)
		if len(rows) != 1 {
			t.Fatalf("the owner's tournaments %v, want the one created", rows)
		}

		row, _ := rows[0].(map[string]any)
		return row["starts_at"]
	}
	if got := listedStart(); got != float64(startsAt) {
		t.Errorf("the list has the start %v, want %d", got, startsAt)
	}

	longest := strings.Repeat("大", 1000)
	for _, refused := range []map[string]any{
		{"starts_at": -1},
		{"starts_at": 1e12},
		{"starts_at": "soon"},
		{"description": map[string]any{}},
		{"description": map[string]any{"en": strings.Repeat("a", 1001)}},
	} {
		if answer := changeSettings(t, owner, id, refused); answer.Status != http.StatusBadRequest {
			t.Errorf("%v answered %d %s, want 400", refused, answer.Status, answer.Body)
		}
	}

	for _, change := range []map[string]any{{"ja": longest}, {"ru": " Восемь игр.\n\nПриходите! \n"}} {
		answer := changeSettings(t, owner, id, map[string]any{"description": change})
		if answer.Status != http.StatusOK {
			t.Fatalf("a description answered %d %s, want 200", answer.Status, answer.Body)
		}
	}

	settings, _ := owner.Get("/api/lobby/tournaments/"+id, nil).JSON(t)["settings"].(map[string]any)
	want := map[string]any{"en": "", "ja": longest, "ru": "Восемь игр.\n\nПриходите!"}
	if diff := cmp.Diff(want, settings["description"]); diff != "" {
		t.Errorf("description saved a language at a time (-want +got):\n%s", diff)
	}

	if settings["starts_at"] != float64(startsAt) {
		t.Errorf("start %v after only the description changed, want %d", settings["starts_at"], startsAt)
	}

	changeSettings(t, owner, id, map[string]any{"starts_at": nil})
	if got := listedStart(); got != nil {
		t.Errorf("the list has the start %v once the owner took it away, want none", got)
	}
}

func TestTournamentChat_ShouldTakeAPlayersLineOnlyWhenTheOwnerAllowsIt(t *testing.T) {
	lobby := lobbytest.New(t, lobbytest.Options{})
	owner := signedIn(t, lobby, "owner")
	tournamentID := newTournament(t, lobby)
	goOnline(t, lobby, tournamentID, "alice")
	page := openPage(t, lobby, tournamentID, "alice")
	sendLine := func() {
		t.Helper()
		if err := wsjson.Write(t.Context(), page, map[string]any{"type": "chat", "text": "hello"}); err != nil {
			t.Fatal(err)
		}
	}

	changeSettings(t, owner, tournamentID, map[string]any{"name": " Summer Cup "})
	sendLine()
	if refusal := readMessageOfType(t, page, "error"); refusal["message"] != "chat_owner_only" {
		t.Errorf("a player's line in a new tournament's chat answered %v, want chat_owner_only", refusal)
	}

	changed := changeSettings(t, owner, tournamentID, map[string]any{"players_can_chat": true}).JSON(t)
	settings, _ := changed["settings"].(map[string]any)
	if settings["name"] != "Summer Cup" {
		t.Errorf("settings %v after only the chat changed, want the name saved before", settings)
	}

	sendLine()
	if chat := readMessageOfType(t, page, "chat"); chat["text"] != "hello" || chat["is_owner"] == true {
		t.Errorf("chat %v once turned on, want the line, not marked as the owner's", chat)
	}

	changeSettings(t, owner, tournamentID, map[string]any{"players_can_chat": false})
	sendLine()
	if refusal := readMessageOfType(t, page, "error"); refusal["message"] != "chat_owner_only" {
		t.Errorf("a player's line in a chat turned off again answered %v, want chat_owner_only", refusal)
	}

	changeSettings(t, owner, tournamentID, map[string]any{"players_can_chat": false})
	changeSettings(t, owner, tournamentID, map[string]any{"description": map[string]any{"en": "Eight games"}})
	ownerPage := openPage(t, lobby, tournamentID, "owner")
	history, _ := readMessageOfType(t, ownerPage, "history")["messages"].([]any)
	notices := 0
	for _, entry := range history {
		if line, _ := entry.(map[string]any); line["notice"] == "settings_changed" {
			notices++
		}
	}

	if notices != 3 {
		t.Errorf("chat history %v has %d settings notices after 3 changes, a save that changed nothing and a description, want 3", history, notices)
	}

	if err := wsjson.Write(t.Context(), ownerPage, map[string]any{"type": "chat", "text": "round 2 at noon"}); err != nil {
		t.Fatal(err)
	}

	if chat := readMessageOfType(t, page, "chat"); chat["text"] != "round 2 at noon" || chat["is_owner"] != true {
		t.Errorf("a player was sent %v in a chat only the owner writes in, want the owner's line, marked as theirs", chat)
	}

	lobby.Exec(t, "UPDATE tournaments SET finished_at = 1 WHERE id = ?", tournamentID)

	if err := wsjson.Write(t.Context(), ownerPage, map[string]any{"type": "chat", "text": "too late"}); err != nil {
		t.Fatal(err)
	}

	if refusal := readMessageOfType(t, ownerPage, "error"); refusal["message"] != "tournament_finished" {
		t.Errorf("a line on a page that outlived the finish answered %v, want tournament_finished", refusal)
	}
}

func openPage(t *testing.T, lobby *lobbytest.Lobby, tournamentID, username string) *websocket.Conn {
	t.Helper()
	client := lobby.NewClient(t)
	client.Login(username, username+"-password")
	page, status := client.Dial("/ws/tournaments/"+tournamentID, browserOrigin)
	if page == nil {
		t.Fatalf("%s's tournament page handshake = %d, want an upgrade", username, status)
	}

	return page
}

func readUntilClose(t *testing.T, ws *websocket.Conn) []map[string]any {
	t.Helper()
	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	defer cancel()

	var messages []map[string]any
	for {
		_, data, err := ws.Read(ctx)
		if err != nil {
			if _, closed := errors.AsType[websocket.CloseError](err); !closed {
				t.Fatalf("events socket ended without a close frame: %v", err)
			}

			return messages
		}

		var message map[string]any
		if err = json.Unmarshal(data, &message); err != nil {
			t.Fatalf("decode %q: %v", data, err)
		}

		messages = append(messages, message)
	}
}

func toAny(names []string) []any {
	values := make([]any, len(names))
	for i, name := range names {
		values[i] = name
	}

	return values
}

func toNumber(value any) any {
	if n, ok := value.(int); ok {
		return float64(n)
	}

	return value
}

func TestTournamentResults_WhenGamesHaveEnded_ShouldTotalThePlayersOfTheCompletedOnesAndShareATiedPlace(t *testing.T) {
	lobby := lobbytest.New(t, lobbytest.Options{})
	alice := signedIn(t, lobby, "alice")
	aliceID := lobby.UserID(t, "alice")
	signedIn(t, lobby, "owner")
	tournamentID := newTournament(t, lobby)

	seat := func(name, userID string, score, finalScore any) map[string]any {
		return map[string]any{"name": name, "user_id": userID, "score": score, "final_score": finalScore}
	}
	for i, played := range []struct {
		tournamentID string
		endReason    string
		result       []map[string]any
	}{
		{tournamentID, "completed", []map[string]any{
			seat("bob", "b", 40000, 500), seat("alice", aliceID, 30000, 100), seat("carol", "c", 20000, -200), seat("dave", "d", 10000, -500),
		}},
		{tournamentID, "completed", []map[string]any{
			seat("alice", aliceID, 45000, 555), seat("carol", "c", 25000, 355), seat("erin", "e", 20000, -455), seat("frank", "f", 10000, -455),
		}},
		{tournamentID, "completed", []map[string]any{
			seat("ai-easy-1", "", 45000, 555), seat("alice", aliceID, 25000, 5), seat("bob", "b", 20000, -5), seat("ai-easy-2", "", 10000, -555),
		}},
		{tournamentID, "abandoned", []map[string]any{
			seat("alice", aliceID, nil, nil), seat("bob", "b", nil, nil), seat("carol", "c", nil, nil), seat("dave", "d", nil, nil),
		}},
		{"another", "completed", []map[string]any{seat("alice", aliceID, 25000, 0)}},
	} {
		result, err := json.Marshal(played.result)
		if err != nil {
			t.Fatal(err)
		}

		lobby.Exec(t, "INSERT INTO tournament_games "+
			"(game_id, tournament_id, players, created_at, ended_at, end_reason, result) VALUES (?, ?, '[]', ?, ?, ?, ?)",
			fmt.Sprintf("game-%d", i), played.tournamentID, i, i+1, played.endReason, string(result))
	}

	row := func(name string, place, games, score, finalScore int) map[string]any {
		return map[string]any{
			"name": name, "place": float64(place), "games": float64(games), "score": float64(score),
			"final_score": float64(finalScore), "is_viewer": name == "alice", "is_bot": strings.HasPrefix(name, "ai-"),
		}
	}
	want := map[string]any{"results": []any{
		row("alice", 1, 3, 100000, 660), row("ai-easy-1", 2, 1, 45000, 555), row("bob", 3, 2, 60000, 495),
		row("carol", 4, 2, 45000, 155), row("erin", 5, 1, 20000, -455), row("frank", 5, 1, 10000, -455),
		row("dave", 7, 1, 10000, -500), row("ai-easy-2", 8, 1, 10000, -555),
	}}
	if diff := cmp.Diff(want, alice.Get("/api/lobby/tournaments/"+tournamentID+"/results", nil).JSON(t)); diff != "" {
		t.Errorf("results (-want +got):\n%s", diff)
	}
}

func TestTournamentStats_WhenAsked_ShouldAnswerTheViewersOwnOfThatTournamentAndEndWithIt(t *testing.T) {
	lobby := lobbytest.New(t, lobbytest.Options{})
	alice, owner := signedIn(t, lobby, "alice"), signedIn(t, lobby, "owner")
	tournamentID := newTournament(t, lobby)
	path := "/api/lobby/tournaments/" + tournamentID
	lobby.Exec(t, "INSERT INTO tournament_player_stats (tournament_id, user_id, data) "+
		`VALUES (?1, ?2, '[[1,0,0,0,9],null]'), ('another', ?2, '[[0,0,0,0,4],null]'), (?1, 'stranger', '[[0,0,0,0,5],null]')`,
		tournamentID, lobby.UserID(t, "alice"))

	want := map[string]any{"stats": map[string]any{"places": []any{1.0, 0.0, 0.0, 0.0}, "rounds": 9.0}}
	if diff := cmp.Diff(want, alice.Get(path+"/stats", nil).JSON(t)); diff != "" {
		t.Errorf("alice's stats (-want +got):\n%s", diff)
	}
	if diff := cmp.Diff(map[string]any{"stats": nil}, owner.Get(path+"/stats", nil).JSON(t)); diff != "" {
		t.Errorf("stats of a player without games (-want +got):\n%s", diff)
	}

	guest := lobby.NewClient(t)
	guest.LoginAsGuest()
	refused := guest.Get(path+"/stats", nil)
	if refused.Status != http.StatusForbidden || refused.JSON(t)["error"] != "guest_account" {
		t.Errorf("a guest's stats = %d %s, want 403 guest_account", refused.Status, refused.Body)
	}

	if deleted := owner.PostJSON(path+"/delete", map[string]any{}); deleted.Status != http.StatusOK {
		t.Fatalf("delete the tournament = %d %s", deleted.Status, deleted.Body)
	}

	var kept string
	err := lobby.DB.QueryRowContext(t.Context(), "SELECT group_concat(tournament_id) FROM tournament_player_stats").Scan(&kept)
	if err != nil || kept != "another" {
		t.Errorf("tournaments with stats after the deletion = %q, %v; want only another", kept, err)
	}
	if gone := alice.Get(path+"/stats", nil); gone.Status != http.StatusNotFound {
		t.Errorf("stats of a deleted tournament = %d, want 404", gone.Status)
	}
}
