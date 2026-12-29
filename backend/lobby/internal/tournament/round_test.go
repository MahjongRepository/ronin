package tournament_test

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"

	"github.com/google/go-cmp/cmp"

	"github.com/MahjongRepository/ronin/backend/lobby/internal/lobbytest"
)

func startRound(t *testing.T, client *lobbytest.Client, tournamentID, seating string, players ...string) lobbytest.Response {
	t.Helper()
	return client.PostJSON("/api/lobby/tournaments/"+tournamentID+"/games", map[string]any{"seating": seating, "players": players})
}

func createdTables(gameServer *fakeGameServer) [][]string {
	var tables [][]string
	for _, created := range gameServer.creations() {
		table := make([]string, len(created.Players))
		for i, p := range created.Players {
			table[i] = p.Name
		}
		tables = append(tables, table)
	}

	return tables
}

func addCompletedGame(t *testing.T, lobby *lobbytest.Lobby, tournamentID, gameID string, finalScores map[string]int, seats ...string) {
	t.Helper()
	var result []map[string]any
	for _, name := range seats {
		result = append(result, map[string]any{
			"name": name, "user_id": lobby.UserID(t, name), "score": 25000, "final_score": finalScores[name],
		})
	}
	encodedSeats, err := json.Marshal(seats)
	if err != nil {
		t.Fatal(err)
	}

	encodedResult, err := json.Marshal(result)
	if err != nil {
		t.Fatal(err)
	}

	_, err = lobby.DB.ExecContext(t.Context(), "INSERT INTO tournament_games "+
		"(game_id, tournament_id, players, created_at, ended_at, end_reason, result) VALUES (?, ?, ?, 1, 2, 'completed', ?)",
		gameID, tournamentID, string(encodedSeats), string(encodedResult))
	if err != nil {
		t.Fatal(err)
	}
}

func TestStartRound_WhenRefused_ShouldStartNoGame(t *testing.T) {
	gameServer := &fakeGameServer{}
	lobby := lobbytest.New(t, lobbytest.Options{GameServer: gameServer.handler()})
	owner := signedIn(t, lobby, "owner")
	tournamentID := newTournament(t, lobby)
	stranger := signedIn(t, lobby, "mallory")
	online := []string{"alice", "bob", "carol", "dave", "erin", "frank", "grace"}
	goOnline(t, lobby, tournamentID, online...)
	goOnline(t, lobby, tournamentID, "judy", "sam")
	gameServer.busyUserID = lobby.UserID(t, "judy")

	cases := []struct {
		name    string
		client  *lobbytest.Client
		seating string
		players []string
		status  int
		want    string
	}{
		{"another user", stranger, "random", online[:4], http.StatusNotFound, `{"error":"tournament_not_found"}`},
		{"an incomplete table", owner, "random", online[:5], http.StatusBadRequest, `{"error":"invalid_body"}`},
		{"a player at two seats", owner, "manual", append(online[:7:7], "ALICE"), http.StatusBadRequest, `{"error":"invalid_body"}`},
		{"a player spelled two ways", owner, "swiss", []string{"grace", "GRACE", "alice", "bob"}, http.StatusBadRequest, `{"error":"invalid_body"}`},
		{"a player spelled with a long s", owner, "swiss", []string{"sam", "\u017fam", "alice", "bob"}, http.StatusBadRequest, `{"error":"invalid_body"}`},
		{"an open seat without bots", owner, "manual", []string{"alice", "bob", "carol", ""}, http.StatusBadRequest, `{"error":"invalid_body"}`},
		{"an unknown seating", owner, "seeded", online[:4], http.StatusBadRequest, `{"error":"invalid_body"}`},
		{
			"a player who left", owner, "manual", append(online[:7:7], "heidi"), http.StatusConflict,
			`{"error":"players_not_online","players":["heidi"]}`,
		},
		{
			"a player of another game", owner, "manual", append(online[:7:7], "judy"), http.StatusConflict,
			`{"error":"players_in_game","players":["judy"]}`,
		},
	}
	for _, tc := range cases {
		got := startRound(t, tc.client, tournamentID, tc.seating, tc.players...)
		if got.Status != tc.status || got.Body != tc.want {
			t.Errorf("%s: start answered %d %s, want %d %s", tc.name, got.Status, got.Body, tc.status, tc.want)
		}
	}

	if created := gameServer.creations(); len(created) != 0 {
		t.Errorf("game server got %d creations, want none", len(created))
	}
}

func startRoundWithBots(client *lobbytest.Client, tournamentID, seating, bots string, players ...string) lobbytest.Response {
	return client.PostJSON("/api/lobby/tournaments/"+tournamentID+"/games",
		map[string]any{"seating": seating, "players": players, "bots": bots})
}

func TestStartRound_WhenBotsTakeTheEmptySeats_ShouldSeatThemThereAndNameThemInTheGame(t *testing.T) {
	gameServer := &fakeGameServer{botLevels: []string{"easy"}}
	lobby := lobbytest.New(t, lobbytest.Options{GameServer: gameServer.handler()})
	owner := signedIn(t, lobby, "owner")
	tournamentID := newTournament(t, lobby)
	goOnline(t, lobby, tournamentID, "alice", "bob", "carol", "dave", "erin")
	page := openPage(t, lobby, tournamentID, "owner")

	answer := startRoundWithBots(owner, tournamentID, "manual", "easy", "", "alice", "", "bob", "carol", "dave", "erin", "")

	if diff := cmp.Diff([][]string{{"alice", "bob"}, {"carol", "dave", "erin"}}, createdTables(gameServer)); answer.Status != http.StatusOK || diff != "" {
		t.Fatalf("start answered %d %s, created players (-want +got):\n%s", answer.Status, answer.Body, diff)
	}

	for i, winds := range [][]int{{0, 2}, {3}} {
		created := gameServer.creations()[i]
		if !created.FixedSeats || !slices.Equal(created.BotWinds, winds) || !slices.Equal(created.Bots, slices.Repeat([]string{"easy"}, len(winds))) {
			t.Errorf("table %d created with %v at winds %v, want easy bots at %v", i, created.Bots, created.BotWinds, winds)
		}
	}

	for _, want := range [][]string{{"ai-easy-1", "alice", "ai-easy-2", "bob"}, {"carol", "dave", "erin", "ai-easy-1"}} {
		if diff := cmp.Diff(toAny(want), readMessageOfType(t, page, "game_started")["players"]); diff != "" {
			t.Errorf("game_started players (-want +got):\n%s", diff)
		}
	}
}

func TestStartRound_WhenADrawLeavesSeatsOver_ShouldGiveEveryTableOneBotAtMost(t *testing.T) {
	gameServer := &fakeGameServer{}
	lobby := lobbytest.New(t, lobbytest.Options{GameServer: gameServer.handler()})
	owner := signedIn(t, lobby, "owner")
	tournamentID := newTournament(t, lobby)
	players := []string{"alice", "bob", "carol", "dave", "erin", "frank", "grace", "heidi", "ivan"}
	goOnline(t, lobby, tournamentID, players...)

	for _, tc := range []struct {
		levels []string
		bots   string
		want   string
	}{
		{[]string{"hard"}, "hard", `400 {"error":"invalid_body"}`},
		{nil, "easy", `503 {"error":"game_server_unavailable"}`},
		{[]string{"easy"}, "medium", `409 {"error":"bots_unavailable"}`},
		{[]string{"medium"}, "easy", `409 {"error":"bots_unavailable"}`},
	} {
		gameServer.botLevels = tc.levels
		refused := startRoundWithBots(owner, tournamentID, "swiss", tc.bots, players...)
		if got := fmt.Sprintf("%d %s", refused.Status, refused.Body); got != tc.want {
			t.Errorf("start with %s bots of a server running %v answered %s, want %s", tc.bots, tc.levels, got, tc.want)
		}
	}

	gameServer.botLevels = []string{"easy"}
	answer := startRoundWithBots(owner, tournamentID, "swiss", "easy", players...)

	tables := createdTables(gameServer)
	if diff := cmp.Diff(players, slices.Sorted(slices.Values(slices.Concat(tables...)))); answer.Status != http.StatusOK || diff != "" {
		t.Fatalf("start answered %d %s, seated players (-want +got):\n%s", answer.Status, answer.Body, diff)
	}

	for i, table := range tables {
		if bots := gameServer.creations()[i].Bots; len(table) != 3 || len(bots) != 1 {
			t.Errorf("table %d has players %v and bots %v, want three and one", i, table, bots)
		}
	}
}

func TestStartRound_WhenManual_ShouldKeepTheOwnersTablesAndWinds(t *testing.T) {
	gameServer := &fakeGameServer{}
	lobby := lobbytest.New(t, lobbytest.Options{GameServer: gameServer.handler()})
	owner := signedIn(t, lobby, "owner")
	tournamentID := newTournament(t, lobby)
	seats := []string{"dave", "heidi", "alice", "frank", "grace", "bob", "erin", "carol"}
	goOnline(t, lobby, tournamentID, slices.Sorted(slices.Values(seats))...)

	answer := startRound(t, owner, tournamentID, "manual", seats...)

	if diff := cmp.Diff([][]string{seats[:4], seats[4:]}, createdTables(gameServer)); answer.Status != http.StatusOK || diff != "" {
		t.Errorf("start answered %d %s, created tables (-want +got):\n%s", answer.Status, answer.Body, diff)
	}
}

func TestStartRound_WhenATableFails_ShouldTellThePlayersLeftOnThePage(t *testing.T) {
	gameServer := &fakeGameServer{isFull: true}
	lobby := lobbytest.New(t, lobbytest.Options{GameServer: gameServer.handler()})
	owner := signedIn(t, lobby, "owner")
	tournamentID := newTournament(t, lobby)
	players := []string{"alice", "bob", "carol", "dave"}
	goOnline(t, lobby, tournamentID, players...)
	page := openPage(t, lobby, tournamentID, "alice")

	answer := startRound(t, owner, tournamentID, "manual", players...)

	want := `{"tables":[{"players":["alice","bob","carol","dave"],"error":"game_server_full"}]}`
	if answer.Status != http.StatusOK || answer.Body != want {
		t.Errorf("start answered %d %s, want 200 %s", answer.Status, answer.Body, want)
	}

	notice := readMessageOfType(t, page, "notice")
	if diff := cmp.Diff(toAny(players), notice["players"]); notice["notice"] != "game_not_started" || diff != "" {
		t.Errorf("a waiting player was told %v, want game_not_started for their table", notice)
	}
}

func TestStartRound_WhenSwiss_ShouldSplitPastOpponentsByScoreAndGiveNewWinds(t *testing.T) {
	gameServer := &fakeGameServer{}
	lobby := lobbytest.New(t, lobbytest.Options{GameServer: gameServer.handler()})
	owner := signedIn(t, lobby, "owner")
	tournamentID := newTournament(t, lobby)
	var players []string
	scores := map[string]int{}
	for i := range 16 {
		name := fmt.Sprintf("player%02d", i)
		players = append(players, name)
		scores[name] = []int{500, 100, -200, -400}[i/4] + 10*(3-i%4)
	}
	goOnline(t, lobby, tournamentID, players...)
	pastWind := map[string]int{}
	for table := range 4 {
		seats := make([]string, 4)
		for tier := range 4 {
			wind := (tier + table) % 4
			seats[wind] = players[tier*4+table]
			pastWind[seats[wind]] = wind
		}

		addCompletedGame(t, lobby, tournamentID, fmt.Sprintf("game-%d", table), scores, seats...)
	}

	answer := startRound(t, owner, tournamentID, "swiss", players...)
	tables := createdTables(gameServer)
	if answer.Status != http.StatusOK || len(tables) != 4 {
		t.Fatalf("start answered %d %s with %d creations, want 4", answer.Status, answer.Body, len(tables))
	}

	for i, table := range tables {
		if diff := cmp.Diff(players[i*4:i*4+4], slices.Sorted(slices.Values(table))); diff != "" {
			t.Errorf("table %d, want the players of neighbouring scores (-want +got):\n%s", i, diff)
		}

		for wind, name := range table {
			if pastWind[name] == wind {
				t.Errorf("%s sits at wind %d in both games", name, wind)
			}
		}
	}
}

func TestStartRound_WhenTheOwnersOwnGameTakesThemOffThePage_ShouldStartEveryTable(t *testing.T) {
	gameServer := &fakeGameServer{}
	lobby := lobbytest.New(t, lobbytest.Options{GameServer: gameServer.handler()})
	owner := signedIn(t, lobby, "owner")
	tournamentID := newTournament(t, lobby)
	readMessageOfType(t, openPage(t, lobby, tournamentID, "owner"), "joined")
	goOnline(t, lobby, tournamentID, "alice", "bob", "carol", "dave", "erin", "frank", "grace")

	ctx, leave := context.WithCancel(t.Context())
	defer leave()
	gameServer.onCreate = leave
	body := `{"seating":"manual","players":["owner","alice","bob","carol","dave","erin","frank","grace"]}`
	request := httptest.NewRequestWithContext(ctx, http.MethodPost, "/api/lobby/tournaments/"+tournamentID+"/games", strings.NewReader(body))
	request.Header.Set("X-Csrf-Token", owner.CSRFToken())
	for _, name := range []string{"csrf_token", "session_id"} {
		request.AddCookie(&http.Cookie{Name: name, Value: owner.Cookie(name)})
	}

	lobby.App.Handler().ServeHTTP(httptest.NewRecorder(), request)

	if created := gameServer.creations(); len(created) != 2 {
		t.Errorf("game server got %d creations after the owner's page left, want 2", len(created))
	}
}

func TestTournamentAPI_WhenAskedForADraw_ShouldSeatThePlayersOrStartNothing(t *testing.T) {
	gameServer := &fakeGameServer{}
	lobby := lobbytest.New(t, lobbytest.Options{GameServer: gameServer.handler()})
	ownerKey := http.Header{"X-Api-Key": {apiToken(t, signedIn(t, lobby, "owner"))}}
	tournamentID := newTournament(t, lobby)
	first, second := []string{"alice", "bob", "carol", "dave"}, []string{"erin", "frank", "grace", "heidi"}
	players := slices.Concat(first, second)
	goOnline(t, lobby, tournamentID, players...)
	draw := func(names []string) lobbytest.Response {
		return startTables(t, lobby, tournamentID, ownerKey, map[string]any{"seating": "swiss", "players": names})
	}

	refused := draw(append(players[:7:7], "ivan"))
	if want := `{"error":"players_not_online","players":["ivan"]}`; refused.Status != http.StatusConflict || refused.Body != want {
		t.Errorf("a draw with a player offline answered %d %s, want 409 %s", refused.Status, refused.Body, want)
	}

	gameServer.isFull = true
	var failed struct {
		Results []struct {
			Error string   `json:"error"`
			Table []string `json:"table"`
		} `json:"results"`
	}
	if err := json.Unmarshal([]byte(draw(first).Body), &failed); err != nil || len(failed.Results) != 1 {
		t.Fatalf("a draw on a full game server answered %+v (%v), want one result", failed, err)
	}

	result := failed.Results[0]
	if diff := cmp.Diff(first, slices.Sorted(slices.Values(result.Table))); result.Error != "game_server_full" || diff != "" {
		t.Errorf("failed table %+v, want game_server_full with its seats (-want +got):\n%s", result, diff)
	}

	if created := gameServer.creations(); len(created) != 0 {
		t.Fatalf("game server got %d creations from the refused draws, want none", len(created))
	}

	gameServer.isFull = false
	addCompletedGame(t, lobby, tournamentID, "game-1", nil, first...)
	addCompletedGame(t, lobby, tournamentID, "game-2", nil, second...)
	answer := draw(players)
	tables := createdTables(gameServer)
	if answer.Status != http.StatusOK || len(tables) != 2 {
		t.Fatalf("draw answered %d %s with %d creations, want 2", answer.Status, answer.Body, len(tables))
	}

	for _, table := range tables {
		met := 0
		for _, name := range table {
			if slices.Contains(first, name) {
				met++
			}
		}

		if met != 2 {
			t.Errorf("table %v has %d players of one past table, want 2 of each", table, met)
		}
	}
}
