package seating_test

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"testing"
	"time"

	"github.com/coder/websocket"
	"github.com/google/go-cmp/cmp"

	"github.com/MahjongRepository/ronin/backend/lobby/internal/lobbytest"
)

var browserOrigin = http.Header{"Origin": {lobbytest.AllowedOrigin}}

func readMessageOfType(t *testing.T, ws *websocket.Conn, messageType string) map[string]any {
	t.Helper()
	for {
		message := lobbytest.ReadJSON(t, ws)
		if message["type"] == messageType {
			return message
		}
	}
}

func readCloseSkippingMessages(t *testing.T, ws *websocket.Conn) websocket.CloseError {
	t.Helper()
	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	defer cancel()

	for {
		_, _, err := ws.Read(ctx)
		if err == nil {
			continue
		}

		closed, ok := errors.AsType[websocket.CloseError](err)
		if !ok {
			t.Fatalf("socket ended without a close frame: %v", err)
		}

		return closed
	}
}

func signedIn(t *testing.T, lobby *lobbytest.Lobby, username string) *lobbytest.Client {
	t.Helper()
	client := lobby.NewClient(t)
	client.Register(username, username+"-password")
	return client
}

func joinRoom(t *testing.T, client *lobbytest.Client, roomID string) *websocket.Conn {
	t.Helper()
	ws, status := client.Dial("/ws/rooms/"+roomID, browserOrigin)
	if ws == nil {
		t.Fatalf("room handshake = %d, want an upgrade", status)
	}

	readMessageOfType(t, ws, "room_joined")
	return ws
}

func standByMedium(t *testing.T, lobby *lobbytest.Lobby, apiKey string) *websocket.Conn {
	t.Helper()
	bot := standbyAs(t, lobby, apiKey, "medium")
	if diff := cmp.Diff(standbyJoined(), lobbytest.ReadJSON(t, bot)); diff != "" {
		t.Fatalf("bot standby (-want +got):\n%s", diff)
	}

	return bot
}

func send(t *testing.T, ws *websocket.Conn, message map[string]any) {
	t.Helper()
	data, err := json.Marshal(message)
	if err != nil {
		t.Fatal(err)
	}

	if err = ws.Write(t.Context(), websocket.MessageText, data); err != nil {
		t.Fatalf("send %s: %v", data, err)
	}
}

func TestRoomStart_WhenTheOwnerStartsWithBots_ShouldGiveEachHumanItsOwnOpaqueTicket(t *testing.T) {
	gameServer := newFakeGameServer()
	lobby := lobbytest.New(t, lobbytest.Options{GameServer: gameServer.handler()})
	botKey := lobby.CreateBot(t, "ai-medium")
	alice := signedIn(t, lobby, "alice")
	bob := signedIn(t, lobby, "bob")

	roomID := createRoom(t, alice, struct{}{})
	owner := joinRoom(t, alice, roomID)
	guest := joinRoom(t, bob, roomID)
	start := map[string]any{"type": "start_game", "bots": map[string]int{"medium": 1}, "tsumogiri": 1}

	bot := standByMedium(t, lobby, botKey)
	send(t, guest, map[string]any{"type": "set_ready", "ready": true})
	readMessageOfType(t, owner, "player_ready_changed")
	gameServer.mu.Lock()
	gameServer.nextCreateStatus = http.StatusServiceUnavailable
	gameServer.mu.Unlock()
	send(t, owner, start)

	for name, ws := range map[string]*websocket.Conn{"owner": owner, "guest": guest} {
		if got := readMessageOfType(t, ws, "error")["message"]; got != "game_server_full" {
			t.Errorf("%s told %v after a full game server, want game_server_full", name, got)
		}
	}
	if code := lobbytest.ReadClose(t, bot); code != websocket.StatusNormalClosure {
		t.Errorf("released bot's close = %d, want 1000", code)
	}

	bot = standByMedium(t, lobby, botKey)
	send(t, guest, map[string]any{"type": "set_ready", "ready": true})
	readMessageOfType(t, owner, "player_ready_changed")
	send(t, owner, start)

	sockets := map[string]*websocket.Conn{"alice": owner, "bob": guest, "ai-medium": bot}
	tickets := map[string]string{}
	for name, ws := range sockets {
		handoff := readMessageOfType(t, ws, "game_starting")
		tickets[name], _ = handoff["game_ticket"].(string)
		if code := lobbytest.ReadClose(t, ws); code != websocket.StatusNormalClosure {
			t.Errorf("%s's close after game_starting = %d, want 1000", name, code)
		}
	}

	gameServer.mu.Lock()
	defer gameServer.mu.Unlock()
	if len(gameServer.created) != 2 {
		t.Fatalf("game server got %d creations, want the refused one and the started one", len(gameServer.created))
	}

	game := gameServer.created[1]
	sent := map[string]string{}
	distinct := map[string]bool{}
	for _, p := range game.Players {
		sent[p.Name] = p.GameTicket
		distinct[p.GameTicket] = true
	}
	if diff := cmp.Diff(sent, tickets); diff != "" {
		t.Errorf("tickets handed to each player differ from those created (-sent +handed):\n%s", diff)
	}
	if len(distinct) != len(sockets) || distinct[""] {
		t.Errorf("tickets %v, want one distinct non-empty ticket per player", sent)
	}
	if game.Authorization != "Bearer test-internal-secret" || game.NumAIPlayers != 1 {
		t.Errorf("creation bearer %q with %d AI players, want the internal bearer and 1", game.Authorization, game.NumAIPlayers)
	}
}

func createRoom(t *testing.T, owner *lobbytest.Client, body any) string {
	t.Helper()
	created := owner.PostJSON("/api/lobby/rooms", body)
	if created.Status != http.StatusCreated {
		t.Fatalf("create a room = %d %s, want 201", created.Status, created.Body)
	}

	roomID, _ := created.JSON(t)["room_id"].(string)
	return roomID
}

func tableOf(message map[string]any) any {
	settings, _ := message["settings"].(map[string]any)
	return settings["table"]
}

func TestChangeSettings_WhenTheOwnerChangesOneField_ShouldReachTheGuestAndClearReady(t *testing.T) {
	lobby := lobbytest.New(t, lobbytest.Options{})
	alice := signedIn(t, lobby, "alice")
	roomID := createRoom(t, alice, struct{}{})
	owner := joinRoom(t, alice, roomID)
	guest := joinRoom(t, signedIn(t, lobby, "bob"), roomID)
	send(t, guest, map[string]any{"type": "set_ready", "ready": true})
	if readMessageOfType(t, owner, "player_ready_changed")["can_start"] != true {
		t.Fatal("the room cannot start with its guest ready")
	}

	send(t, owner, map[string]any{"type": "change_settings", "table": map[string]any{"timer": "3+5"}})

	changed := readMessageOfType(t, guest, "settings_changed")
	want := map[string]any{"timer": "3+5", "live_delay_minutes": float64(5), "hints": true}
	if diff := cmp.Diff(want, tableOf(changed)); diff != "" {
		t.Errorf("table the guest is told (-want +got):\n%s", diff)
	}
	if changed["can_start"] != false {
		t.Error("the room can still start, want the guest's ready flag cleared")
	}
}

func TestChangeSettings_WhenAGuestSendsIt_ShouldBeRefusedAsNotOwner(t *testing.T) {
	lobby := lobbytest.New(t, lobbytest.Options{})
	alice := signedIn(t, lobby, "alice")
	roomID := createRoom(t, alice, struct{}{})
	joinRoom(t, alice, roomID)
	guest := joinRoom(t, signedIn(t, lobby, "bob"), roomID)

	send(t, guest, map[string]any{"type": "change_settings", "table": map[string]any{"hints": false}})

	if diff := cmp.Diff(refusal("not_owner"), lobbytest.ReadJSON(t, guest)); diff != "" {
		t.Errorf("answer to the guest (-want +got):\n%s", diff)
	}
}

func TestRoomStart_WhenTheTableIsCustomised_ShouldPlayAndFollowWithItsSettings(t *testing.T) {
	gameServer := newFakeGameServer()
	lobby := lobbytest.New(t, lobbytest.Options{GameServer: gameServer.handler()})
	alice := signedIn(t, lobby, "alice")
	table := map[string]any{"timer": "60+0", "live_delay_minutes": float64(0), "hints": false}
	owner := joinRoom(t, alice, createRoom(t, alice, map[string]any{"table": table}))

	send(t, owner, map[string]any{"type": "start_game", "bots": map[string]int{}, "tsumogiri": 3})
	gameID, _ := readMessageOfType(t, owner, "game_starting")["game_id"].(string)

	gameServer.mu.Lock()
	created := gameServer.created[0]
	gameServer.mu.Unlock()
	want := createdGame{TurnSeconds: new(60), BankSeconds: new(0), ObserveDelaySeconds: new(0), Hints: new(false)}
	got := createdGame{
		TurnSeconds: created.TurnSeconds, BankSeconds: created.BankSeconds,
		ObserveDelaySeconds: created.ObserveDelaySeconds, Hints: created.Hints,
	}
	if diff := cmp.Diff(want, got); diff != "" {
		t.Errorf("settings sent to the game server (-want +got):\n%s", diff)
	}

	lobbytest.ReadClose(t, owner)
	followRoom := alice.Get("/games/"+gameID+"/continue", nil).Header.Get("Location")
	config := alice.Get("/api/lobby"+followRoom, nil).JSON(t)
	if diff := cmp.Diff(any(table), config["table"]); diff != "" {
		t.Errorf("follow room's table from %q (-want +got):\n%s", followRoom, diff)
	}
}

func TestCredentialRevocation_WhenTheUserLogsOut_ShouldCloseTheirLobbySocketWith4001(t *testing.T) {
	lobby := lobbytest.New(t, lobbytest.Options{})
	alice := signedIn(t, lobby, "alice")
	feed, status := alice.Dial("/ws/lobby", browserOrigin)
	if feed == nil {
		t.Fatalf("lobby feed handshake = %d, want an upgrade", status)
	}

	readMessageOfType(t, feed, "rooms")
	token := alice.CSRFToken()
	alice.Do(http.MethodPost, "/logout", http.Header{"Content-Type": {"application/x-www-form-urlencoded"}}, []byte("csrf_token="+token))

	closed := readCloseSkippingMessages(t, feed)
	want := websocket.CloseError{Code: 4001, Reason: "credential_revoked"}
	if diff := cmp.Diff(want, closed); diff != "" {
		t.Errorf("lobby feed close (-want +got):\n%s", diff)
	}
}
