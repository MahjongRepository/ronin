package seating_test

import (
	"net/http"
	"testing"
	"time"

	"github.com/coder/websocket"
	"github.com/google/go-cmp/cmp"

	"github.com/MahjongRepository/ronin/backend/lobby/internal/gameserver"
	"github.com/MahjongRepository/ronin/backend/lobby/internal/lobbytest"
	"github.com/MahjongRepository/ronin/backend/lobby/internal/seating"
)

var startWithBots = map[string]any{"type": "start_with_bots"}

func dialRanked(t *testing.T, client *lobbytest.Client, gameType string) *websocket.Conn {
	t.Helper()
	ws, status := client.Dial("/ws/ranked/"+gameType, browserOrigin)
	if ws == nil {
		t.Fatalf("ranked handshake = %d, want an upgrade", status)
	}

	return ws
}

func waitForRanked(t *testing.T, client *lobbytest.Client, gameType string) (*websocket.Conn, map[string]any) {
	t.Helper()
	ws := dialRanked(t, client, gameType)
	state := lobbytest.ReadJSON(t, ws)
	if state["type"] != "ranked_queue" {
		t.Fatalf("answer to a ranked join = %v, want the queue", state)
	}

	return ws, state
}

func expectRankedQueueOnceReleased(t *testing.T, client *lobbytest.Client, gameType string) {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for {
		state := lobbytest.ReadJSON(t, dialRanked(t, client, gameType))
		if state["type"] == "ranked_queue" {
			return
		}

		if state["message"] != "match_starting" || time.Now().After(deadline) {
			t.Fatalf("answer to a ranked join after a start = %v, want the queue", state)
		}
	}
}

func setRank(t *testing.T, lobby *lobbytest.Lobby, username string, seats int, rank string) {
	t.Helper()
	lobby.Exec(t, "INSERT INTO player_ranks (user_id, seats, rank, points, lasts_in_a_row, "+
		"solo_games, solo_places, people_games, people_places) VALUES (?, ?, ?, 0, 0, 0, 0, 0, 0)",
		lobby.UserID(t, username), seats, rank)
}

func (f *fakeGameServer) creations() []createdGame {
	f.mu.Lock()
	defer f.mu.Unlock()

	return append([]createdGame(nil), f.created...)
}

func expectRefused(t *testing.T, who string, ws *websocket.Conn, reason string) {
	t.Helper()
	if diff := cmp.Diff(refusal(reason), readMessageOfType(t, ws, "error")); diff != "" {
		t.Errorf("%s (-want +got):\n%s", who, diff)
	}

	if code := lobbytest.ReadClose(t, ws); code != 4000 {
		t.Errorf("%s: close = %d, want 4000", who, code)
	}
}

func TestRankedQueue_WhenAGuestJoins_ShouldRefuseItAndQueueNobody(t *testing.T) {
	lobby := lobbytest.New(t, lobbytest.Options{})
	guest := lobby.NewClient(t)
	guest.LoginAsGuest()

	expectRefused(t, "a guest's ranked join", dialRanked(t, guest, "hanchan"), "guest_account")

	_, state := waitForRanked(t, signedIn(t, lobby, "alice"), "hanchan")
	if diff := cmp.Diff(float64(1), state["waiting"]); diff != "" {
		t.Errorf("how many wait after the refused guest (-want +got):\n%s", diff)
	}
}

func TestRankedStart_WhenRanksDiffer_ShouldPlayTheRankedTableWithTheLowestRanksBots(t *testing.T) {
	gameServer := newFakeGameServer()
	gameServer.runBots("easy", "medium", "hard")
	lobby := lobbytest.New(t, lobbytest.Options{GameServer: gameServer.handler()})
	lobbytest.ReadJSON(t, standbyAs(t, lobby, lobby.CreateBot(t, "ai-easy"), "easy"))
	alice, bob := signedIn(t, lobby, "alice"), signedIn(t, lobby, "bob")
	setRank(t, lobby, "alice", 4, "3d")
	first, _ := waitForRanked(t, alice, "tonpusen")
	second, _ := waitForRanked(t, bob, "tonpusen")

	send(t, second, startWithBots)

	for _, ws := range []*websocket.Conn{first, second} {
		readMessageOfType(t, ws, "game_starting")
	}

	created := gameServer.creations()[0]
	if len(created.Players) != 2 {
		t.Errorf("created with %d players, want the two who waited", len(created.Players))
	}

	created.Authorization, created.Players = "", nil
	want := createdGame{
		Ranked: true, Bots: []string{"easy", "easy"}, TurnSeconds: new(5), BankSeconds: new(20),
		ObserveDelaySeconds: new(300), Hints: new(true), Length: new("tonpusen"), Rules: standardRules(),
	}
	if diff := cmp.Diff(want, created); diff != "" {
		t.Errorf("game sent to the game server (-want +got):\n%s", diff)
	}

	if idle := lobby.App.Seating().ClaimBots(gameserver.FourPlayer, map[seating.BotLevel]int{seating.BotEasy: 1}); len(idle) != 1 {
		t.Error("the ranked game claimed the idle standby bot")
	}
}

func TestRankedDeadline_WhenTheFirstWaiterLeft_ShouldStillStartWithBotsForTheOneWhoStays(t *testing.T) {
	gameServer := newFakeGameServer()
	gameServer.runBots("easy", "medium")
	lobby := lobbytest.New(t, lobbytest.Options{GameServer: gameServer.handler(), RankedWait: time.Hour})
	alice, bob := signedIn(t, lobby, "alice"), signedIn(t, lobby, "bob")
	setRank(t, lobby, "bob", 3, "1d")
	first, _ := waitForRanked(t, alice, "sanma_hanchan")
	second, _ := waitForRanked(t, bob, "sanma_hanchan")
	deadline := lobby.App.Seating().RankedDeadline("sanma_hanchan")

	if err := first.Close(websocket.StatusNormalClosure, ""); err != nil {
		t.Fatal(err)
	}

	if diff := cmp.Diff(float64(1), readMessageOfType(t, second, "ranked_queue")["waiting"]); diff != "" {
		t.Errorf("how many wait once alice left (-want +got):\n%s", diff)
	}

	if diff := cmp.Diff(deadline, lobby.App.Seating().RankedDeadline("sanma_hanchan")); diff != "" {
		t.Errorf("the deadline once alice left (-want +got):\n%s", diff)
	}

	if !lobby.App.Seating().ExpireRankedWait("sanma_hanchan") {
		t.Error("the deadline went with alice, want it kept for bob")
	}

	readMessageOfType(t, second, "game_starting")
	created := gameServer.creations()[0]
	if diff := cmp.Diff([]string{"medium", "easy"}, created.Bots); diff != "" || created.Mode != "sanma" || len(created.Players) != 1 {
		t.Errorf("created mode %q with %d players, want sanma with bob alone; the bots of 1 dan (-want +got):\n%s",
			created.Mode, len(created.Players), diff)
	}
}

func TestRankedQueue_WhenTheTableFills_ShouldStartBeforeTheDeadline(t *testing.T) {
	gameServer := newFakeGameServer()
	gameServer.runBots("easy", "medium")
	lobby := lobbytest.New(t, lobbytest.Options{GameServer: gameServer.handler(), RankedWait: time.Hour})

	var waiting []*websocket.Conn
	for _, name := range []string{"alice", "bob", "carol"} {
		ws, _ := waitForRanked(t, signedIn(t, lobby, name), "sanma_hanchan")
		waiting = append(waiting, ws)
	}

	for _, ws := range waiting {
		readMessageOfType(t, ws, "game_starting")
	}
}

func TestRankedQueue_WhenTheGameServerRunsNoMediumBots_ShouldStartOnlyFullTablesUntilTheyComeBack(t *testing.T) {
	gameServer := newFakeGameServer()
	gameServer.runBots("easy")
	lobby := lobbytest.New(t, lobbytest.Options{
		GameServer: gameServer.handler(), GamesPoll: 10 * time.Millisecond, RankedWait: time.Nanosecond,
	})
	alice, bob := signedIn(t, lobby, "alice"), signedIn(t, lobby, "bob")
	first, _ := waitForRanked(t, alice, "hanchan")
	second, state := waitForRanked(t, bob, "hanchan")
	want := map[string]any{
		"type": "ranked_queue", "game_type": "hanchan", "waiting": float64(2), "seats": float64(4),
		"seconds_left": float64(0), "bots_available": false,
	}
	if diff := cmp.Diff(want, state); diff != "" {
		t.Errorf("queue past its deadline (-want +got):\n%s", diff)
	}

	send(t, second, startWithBots)

	var full []*websocket.Conn
	for _, name := range []string{"carol", "dave", "erin"} {
		ws, _ := waitForRanked(t, signedIn(t, lobby, name), "sanma_tonpusen")
		full = append(full, ws)
	}

	for _, ws := range full {
		readMessageOfType(t, ws, "game_starting")
	}

	if created := gameServer.creations(); len(created) != 1 || len(created[0].Players) != 3 || len(created[0].Bots) != 0 {
		t.Fatalf("created %+v without medium bots, want only the full table", created)
	}

	gameServer.runBots("easy", "medium")
	for _, ws := range []*websocket.Conn{first, second} {
		readMessageOfType(t, ws, "game_starting")
	}

	if created := gameServer.creations(); len(created) != 2 {
		t.Errorf("%d games created once the bots came back, want one more", len(created)-1)
	}
}

func TestRankedQueue_WhenAWaiterGoesElsewhere_ShouldKeepTheAccountInOnePlace(t *testing.T) {
	gameServer := newFakeGameServer()
	gameServer.runBots("easy", "medium")
	lobby := lobbytest.New(t, lobbytest.Options{GameServer: gameServer.handler()})
	alice := signedIn(t, lobby, "alice")
	roomID := createRoom(t, alice, struct{}{})
	token, _ := alice.PostJSON("/api/lobby/api-token", struct{}{}).JSON(t)["token"].(string)
	older, _ := waitForRanked(t, alice, "hanchan")

	byToken, status := lobby.NewClient(t).Dial("/ws/ranked/hanchan", http.Header{"X-Api-Key": {token}})
	if byToken == nil {
		t.Fatalf("ranked handshake with an API token = %d, want an upgrade", status)
	}

	expectRefused(t, "a ranked join with an API token", byToken, "browser_session_required")
	expectRefused(t, "a room join while waiting", dialRoomPage(t, alice, roomID, "phone"), "already_in_queue")

	newer, _ := waitForRanked(t, alice, "tonpusen")
	expectRefused(t, "the older queue", older, "replaced_by_new_connection")
	feed, status := alice.Dial("/ws/lobby", browserOrigin)
	if feed == nil {
		t.Fatalf("lobby feed handshake = %d, want an upgrade", status)
	}

	want := map[string]any{"hanchan": float64(0), "tonpusen": float64(1), "sanma_hanchan": float64(0), "sanma_tonpusen": float64(0)}
	if diff := cmp.Diff(want, readMessageOfType(t, feed, "ranked_waiting")["waiting"]); diff != "" {
		t.Errorf("who waits, told to a new watcher (-want +got):\n%s", diff)
	}

	send(t, newer, startWithBots)
	readMessageOfType(t, newer, "game_starting")
	if created := gameServer.creations(); len(created) != 1 || *created[0].Length != "tonpusen" {
		t.Errorf("created %+v, want one tonpusen game", created)
	}
}

func TestRankedStart_WhenItFailsOrItsGameEnds_ShouldLetEveryWaiterQueueAgain(t *testing.T) {
	gameServer := newFakeGameServer()
	gameServer.runBots("easy", "medium")
	lobby := lobbytest.New(t, lobbytest.Options{GameServer: gameServer.handler()})
	alice, bob := signedIn(t, lobby, "alice"), signedIn(t, lobby, "bob")
	first, _ := waitForRanked(t, alice, "hanchan")
	second, _ := waitForRanked(t, bob, "hanchan")

	gameServer.mu.Lock()
	gameServer.nextCreateStatus = http.StatusServiceUnavailable
	gameServer.mu.Unlock()
	send(t, second, startWithBots)
	expectRefused(t, "alice after a failed start", first, "game_server_full")
	expectRefused(t, "bob after a failed start", second, "game_server_full")

	first, _ = waitForRanked(t, alice, "hanchan")
	second, _ = waitForRanked(t, bob, "hanchan")
	send(t, first, startWithBots)
	readMessageOfType(t, first, "game_starting")
	readMessageOfType(t, second, "game_starting")
	gameServer.endGames()

	expectRankedQueueOnceReleased(t, alice, "hanchan")
	expectRankedQueueOnceReleased(t, bob, "hanchan")
}

func TestRankedQueue_WhenATournamentStartsAWaitersGame_ShouldLetTheWaiterGoOnlyOnceTheStartCannotFail(t *testing.T) {
	gameServer := newFakeGameServer()
	gameServer.runBots("easy", "medium")
	lobby := lobbytest.New(t, lobbytest.Options{GameServer: gameServer.handler()})
	alice := signedIn(t, lobby, "alice")
	tournamentID, _ := alice.PostJSON("/api/lobby/tournaments", map[string]string{"name": "Spring Cup"}).JSON(t)["tournament_id"].(string)
	page, status := alice.Dial("/ws/tournaments/"+tournamentID, browserOrigin)
	if page == nil {
		t.Fatalf("tournament page handshake = %d, want an upgrade", status)
	}
	readMessageOfType(t, page, "joined")
	waiting, _ := waitForRanked(t, alice, "hanchan")
	startRound := func() {
		t.Helper()
		round := map[string]any{"seating": "random", "players": []string{"alice"}, "bots": "easy"}
		if got := alice.PostJSON("/api/lobby/tournaments/"+tournamentID+"/games", round); got.Status != http.StatusOK {
			t.Fatalf("tournament round = %d %s, want 200", got.Status, got.Body)
		}
	}

	gameServer.mu.Lock()
	gameServer.nextCreateStatus = http.StatusServiceUnavailable
	gameServer.mu.Unlock()
	startRound()
	lobby.Exec(t, "CREATE TRIGGER fail_insert BEFORE INSERT ON tournament_games BEGIN SELECT RAISE(ABORT, 'disk full'); END")
	startRound()
	if created := len(gameServer.creations()); created != 2 {
		t.Fatalf("creations asked of the game server = %d, want the refused and the unrecorded one", created)
	}

	gameServer.endGames()
	lobby.Exec(t, "DROP TRIGGER fail_insert")
	_, state := waitForRanked(t, signedIn(t, lobby, "bob"), "hanchan")
	if diff := cmp.Diff(float64(2), state["waiting"]); diff != "" {
		t.Errorf("how many wait after two failed rounds (-want +got):\n%s", diff)
	}

	startRound()
	readMessageOfType(t, page, "game_starting")
	expectRefused(t, "alice once the round started", waiting, "already_in_game")
}
