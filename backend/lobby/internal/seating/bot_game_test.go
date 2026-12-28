package seating_test

import (
	"fmt"
	"net/http"
	"testing"

	"github.com/coder/websocket"
	"github.com/google/go-cmp/cmp"

	"github.com/MahjongRepository/ronin/backend/lobby/internal/gameserver"
	"github.com/MahjongRepository/ronin/backend/lobby/internal/lobbytest"
	"github.com/MahjongRepository/ronin/backend/lobby/internal/seating"
)

const botGamesPath = "/api/lobby/bot-games"

func standByThree(t *testing.T, lobby *lobbytest.Lobby, keys []string) []*websocket.Conn {
	t.Helper()
	var bots []*websocket.Conn
	for _, key := range keys {
		bots = append(bots, standByMedium(t, lobby, key))
	}

	return bots
}

func TestBotGame_WhenAskedForALevel_ShouldSeatTheUserWithThreeOfItsBotsAndHandEachItsOwnTicket(t *testing.T) {
	gameServer := newFakeGameServer()
	lobby := lobbytest.New(t, lobbytest.Options{GameServer: gameServer.handler()})
	alice := signedIn(t, lobby, "alice")
	var keys []string
	for i := range 3 {
		keys = append(keys, lobby.CreateBot(t, fmt.Sprintf("ai-medium-%d", i)))
	}

	ask := map[string]string{"level": "medium"}
	bots := standByThree(t, lobby, keys[:2])
	if got := alice.PostJSON(botGamesPath, ask); got.Status != http.StatusConflict || got.JSON(t)["error"] != "bots_unavailable" {
		t.Errorf("with two idle bots = %d %s, want 409 bots_unavailable", got.Status, got.Body)
	}

	bots = append(bots, standByThree(t, lobby, keys[2:])...)
	gameServer.mu.Lock()
	gameServer.nextCreateStatus = http.StatusServiceUnavailable
	gameServer.mu.Unlock()
	if got := alice.PostJSON(botGamesPath, ask); got.Status != http.StatusServiceUnavailable || got.JSON(t)["error"] != "game_server_full" {
		t.Errorf("on a full game server = %d %s, want 503 game_server_full", got.Status, got.Body)
	}
	for _, bot := range bots {
		if code := lobbytest.ReadClose(t, bot); code != websocket.StatusNormalClosure {
			t.Errorf("released bot's close = %d, want 1000", code)
		}
	}

	bots = standByThree(t, lobby, keys)
	started := alice.PostJSON(botGamesPath, ask)
	if started.Status != http.StatusCreated {
		t.Fatalf("start = %d %s, want 201", started.Status, started.Body)
	}

	handoff := started.JSON(t)
	handed := map[any]bool{handoff["game_ticket"]: true}
	for _, bot := range bots {
		message := lobbytest.ReadJSON(t, bot)
		if message["type"] != "game_starting" || message["game_id"] != handoff["game_id"] {
			t.Errorf("bot told %v, want game_starting for the user's game %v", message, handoff["game_id"])
		}
		handed[message["game_ticket"]] = true
	}

	gameServer.mu.Lock()
	game := gameServer.created[len(gameServer.created)-1]
	gameServer.mu.Unlock()
	created := map[any]bool{}
	for _, p := range game.Players {
		created[p.GameTicket] = true
	}
	if diff := cmp.Diff(created, handed); diff != "" || len(handed) != 4 {
		t.Errorf("want each of the 4 players handed their own created ticket (-created +handed):\n%s", diff)
	}
	if game.Players[0].Name != "alice" || game.Players[0].GameTicket != handoff["game_ticket"] {
		t.Errorf("alice was handed %v, want the ticket created for alice", handoff["game_ticket"])
	}

	again := alice.PostJSON(botGamesPath, ask).JSON(t)
	if again["game_id"] != "game-live" || again["game_ticket"] != handoff["game_ticket"] {
		t.Errorf("a second ask while playing = %v, want the live game handed back with its ticket", again)
	}
}

func TestBotGame_WhenTheGameServerRunsTheLevel_ShouldStartWithNoneStandingByAndLeaveAnIdleOneAlone(t *testing.T) {
	gameServer := newFakeGameServer()
	gameServer.runBots("easy", "medium")
	lobby := lobbytest.New(t, lobbytest.Options{GameServer: gameServer.handler()})
	alice := signedIn(t, lobby, "alice")
	standByMedium(t, lobby, lobby.CreateBot(t, "ai-medium"))
	gameServer.mu.Lock()
	gameServer.nextCreateStatus = http.StatusUnprocessableEntity
	gameServer.mu.Unlock()

	ask := map[string]string{"level": "medium"}
	if got := alice.PostJSON(botGamesPath, ask); got.Status != http.StatusConflict || got.JSON(t)["error"] != "bots_unavailable" {
		t.Errorf("a level the game server no longer runs = %d %s, want 409 bots_unavailable", got.Status, got.Body)
	}
	if got := alice.PostJSON(botGamesPath, ask); got.Status != http.StatusCreated {
		t.Fatalf("start = %d %s, want 201", got.Status, got.Body)
	}

	gameServer.mu.Lock()
	created := gameServer.created[1]
	gameServer.mu.Unlock()
	if diff := cmp.Diff([]string{"medium", "medium", "medium"}, created.Bots); diff != "" || len(created.Players) != 1 {
		t.Errorf("created with %d players, want alice alone; its bots (-want +got):\n%s", len(created.Players), diff)
	}
	if idle := lobby.App.Seating().ClaimBots(gameserver.FourPlayer, map[seating.BotLevel]int{seating.BotMedium: 1}); len(idle) != 1 {
		t.Error("the idle medium bot was claimed for a level the game server runs")
	}
}

func TestBotGame_WhenTheUserSitsAtATable_ShouldKeepTheSeatAndLeaveTheBotsIdle(t *testing.T) {
	gameServer := newFakeGameServer()
	lobby := lobbytest.New(t, lobbytest.Options{GameServer: gameServer.handler()})
	alice := signedIn(t, lobby, "alice")
	var keys []string
	for i := range 3 {
		keys = append(keys, lobby.CreateBot(t, fmt.Sprintf("ai-medium-%d", i)))
	}
	standByThree(t, lobby, keys)
	roomID, _ := alice.PostJSON("/api/lobby/rooms", struct{}{}).JSON(t)["room_id"].(string)
	table := joinRoom(t, alice, roomID)

	got := alice.PostJSON(botGamesPath, map[string]string{"level": "medium"})

	if got.Status != http.StatusConflict || got.JSON(t)["error"] != "already_in_room" {
		t.Errorf("seated elsewhere = %d %s, want 409 already_in_room", got.Status, got.Body)
	}
	for seat := 1; seat <= 3; seat++ {
		pickBot(t, table, seat, "medium")
	}
	send(t, table, map[string]any{"type": "start_game"})
	readMessageOfType(t, table, "game_starting")
}

func TestBotGame_WhenAskedForAMixAndATable_ShouldStartThoseBotsOnItsSettings(t *testing.T) {
	gameServer := newFakeGameServer()
	lobby := lobbytest.New(t, lobbytest.Options{GameServer: gameServer.handler()})
	alice := signedIn(t, lobby, "alice")
	standByMedium(t, lobby, lobby.CreateBot(t, "ai-medium-0"))
	for i := range 2 {
		lobbytest.ReadJSON(t, standbyAs(t, lobby, lobby.CreateBot(t, fmt.Sprintf("ai-hard-%d", i)), "hard"))
	}

	started := alice.PostJSON(botGamesPath, map[string]any{
		"table": tableOn(everyRuleChanged(), map[string]any{"timer": "5+10", "live_delay_minutes": 5, "hints": false, "length": "tonpusen"}),
		"bots":  map[string]int{"medium": 1, "hard": 2}, "tsumogiri": 0,
	})
	if started.Status != http.StatusCreated {
		t.Fatalf("start = %d %s, want 201", started.Status, started.Body)
	}

	gameServer.mu.Lock()
	created := gameServer.created[0]
	gameServer.mu.Unlock()
	names := map[string]bool{}
	for _, p := range created.Players {
		names[p.Name] = true
	}
	wantNames := map[string]bool{"alice": true, "ai-medium-0": true, "ai-hard-0": true, "ai-hard-1": true}
	if diff := cmp.Diff(wantNames, names); diff != "" {
		t.Errorf("players sent to the game server (-want +got):\n%s", diff)
	}
	created.Authorization, created.Players = "", nil
	want := createdGame{TurnSeconds: new(5), BankSeconds: new(10), ObserveDelaySeconds: new(300), Hints: new(false), Length: new("tonpusen"), Rules: everyRuleChanged()}
	if diff := cmp.Diff(want, created); diff != "" {
		t.Errorf("settings sent to the game server (-want +got):\n%s", diff)
	}
}

func TestBotGame_WhenAskedForThreeTsumogiri_ShouldStartWithNoBotStandingBy(t *testing.T) {
	gameServer := newFakeGameServer()
	lobby := lobbytest.New(t, lobbytest.Options{GameServer: gameServer.handler()})
	alice := signedIn(t, lobby, "alice")

	started := alice.PostJSON(botGamesPath, map[string]any{
		"table": tableOn(standardRules(), map[string]any{"timer": "5+20", "live_delay_minutes": 5, "hints": true, "length": "hanchan"}),
		"bots":  map[string]int{}, "tsumogiri": 3,
	})
	if started.Status != http.StatusCreated {
		t.Fatalf("start = %d %s, want 201", started.Status, started.Body)
	}

	gameServer.mu.Lock()
	created := gameServer.created[0]
	gameServer.mu.Unlock()
	if len(created.Players) != 1 || created.NumAIPlayers != 3 {
		t.Errorf("sent %d players and %d AI players, want 1 and 3", len(created.Players), created.NumAIPlayers)
	}
}

func TestBotGame_WhenAskedForSanma_ShouldSeatTheUserWithTwoSanmaBotsOnly(t *testing.T) {
	gameServer := newFakeGameServer()
	lobby := lobbytest.New(t, lobbytest.Options{GameServer: gameServer.handler()})
	alice := signedIn(t, lobby, "alice")
	ask := map[string]string{"mode": "sanma", "level": "hard"}
	for i := range 3 {
		lobbytest.ReadJSON(t, standbyAs(t, lobby, lobby.CreateBot(t, fmt.Sprintf("ai-four-%d", i)), "hard"))
	}
	if got := alice.PostJSON(botGamesPath, ask); got.Status != http.StatusConflict || got.JSON(t)["error"] != "bots_unavailable" {
		t.Errorf("with four-player bots only = %d %s, want 409 bots_unavailable", got.Status, got.Body)
	}

	for i := range 2 {
		lobbytest.ReadJSON(t, standbyAs(t, lobby, lobby.CreateBot(t, fmt.Sprintf("ai-sanma-%d", i)), "hard&mode=sanma"))
	}
	if got := alice.PostJSON(botGamesPath, ask); got.Status != http.StatusCreated {
		t.Fatalf("start = %d %s, want 201", got.Status, got.Body)
	}

	gameServer.mu.Lock()
	created := gameServer.created[0]
	gameServer.mu.Unlock()
	names := map[string]bool{}
	for _, p := range created.Players {
		names[p.Name] = true
	}
	if diff := cmp.Diff(map[string]bool{"alice": true, "ai-sanma-0": true, "ai-sanma-1": true}, names); diff != "" {
		t.Errorf("players sent to the game server (-want +got):\n%s", diff)
	}
	if created.Mode != "sanma" {
		t.Errorf("mode sent to the game server = %q, want sanma", created.Mode)
	}
}
