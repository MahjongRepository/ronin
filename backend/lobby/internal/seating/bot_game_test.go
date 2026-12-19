package seating_test

import (
	"fmt"
	"net/http"
	"testing"

	"github.com/coder/websocket"
	"github.com/google/go-cmp/cmp"

	"github.com/MahjongRepository/ronin/backend/lobby/internal/lobbytest"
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
	send(t, table, map[string]any{"type": "start_game", "bots": map[string]int{"medium": 3}, "tsumogiri": 0})
	readMessageOfType(t, table, "game_starting")
}
