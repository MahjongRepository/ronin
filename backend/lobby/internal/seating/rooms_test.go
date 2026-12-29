package seating_test

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/coder/websocket"
	"github.com/google/go-cmp/cmp"

	"github.com/MahjongRepository/ronin/backend/lobby/internal/gameserver"
	"github.com/MahjongRepository/ronin/backend/lobby/internal/lobbytest"
	"github.com/MahjongRepository/ronin/backend/lobby/internal/seating"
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

func standBySanma(t *testing.T, lobby *lobbytest.Lobby, name, level string) *websocket.Conn {
	t.Helper()
	bot := standbyAs(t, lobby, lobby.CreateBot(t, name), level+"&mode=sanma")
	want := map[string]any{"type": "standby_joined", "mode": "sanma"}
	if diff := cmp.Diff(want, lobbytest.ReadJSON(t, bot)); diff != "" {
		t.Fatalf("sanma bot standby (-want +got):\n%s", diff)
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

func TestRoomSocket_WhenThePagePings_ShouldAnswerWithoutChargingItsRequests(t *testing.T) {
	lobby := lobbytest.New(t, lobbytest.Options{})
	alice := signedIn(t, lobby, "alice")
	owner := joinRoom(t, alice, createRoom(t, alice, struct{}{}))

	for range 10 {
		if err := owner.Write(t.Context(), websocket.MessageText, []byte(`{"type":"ping"}`)); err != nil {
			t.Fatal(err)
		}
		if diff := cmp.Diff(map[string]any{"type": "pong"}, lobbytest.ReadJSON(t, owner)); diff != "" {
			t.Fatalf("answer to a ping (-want +got):\n%s", diff)
		}
	}
	for range 10 {
		send(t, owner, map[string]any{"type": "chat", "text": "hi"})
		if got := lobbytest.ReadJSON(t, owner); got["type"] != "chat" {
			t.Fatalf("answer to a chat after the pings = %v, want its echo", got)
		}
	}
}

func TestRoomStart_WhenTheOwnerStartsWithBots_ShouldGiveEachHumanItsOwnOpaqueTicket(t *testing.T) {
	gameServer := newFakeGameServer()
	gameServer.runBots("easy")
	lobby := lobbytest.New(t, lobbytest.Options{GameServer: gameServer.handler(), GamesPoll: 10 * time.Millisecond})
	botKey := lobby.CreateBot(t, "ai-medium")
	alice := signedIn(t, lobby, "alice")
	bob := signedIn(t, lobby, "bob")

	roomID := createRoom(t, alice, struct{}{})
	owner := joinRoom(t, alice, roomID)
	awaitServerBots(t, owner, "easy")
	guest := joinRoom(t, bob, roomID)
	start := map[string]any{"type": "start_game"}
	pickBot(t, owner, 2, "medium")
	pickBot(t, owner, 3, "easy")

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

	sockets := map[string]*websocket.Conn{"alice": owner, "bob": guest, "ai-medium-1": bot}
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
	if game.Authorization != "Bearer test-internal-secret" || len(game.Bots) != 1 {
		t.Errorf("creation bearer %q with %d server bots, want the internal bearer and 1", game.Authorization, len(game.Bots))
	}
}

func TestRoomStart_WhenAGuestReplacesItsSocketDuringAFailedStart_ShouldKeepTheGuestsSeat(t *testing.T) {
	const replacedByItsPage websocket.StatusCode = 4100
	gameServer := newFakeGameServer()
	gameServer.runBots("easy")
	lobby := lobbytest.New(t, lobbytest.Options{GameServer: gameServer.handler(), GamesPoll: 10 * time.Millisecond})
	alice, bob := signedIn(t, lobby, "alice"), signedIn(t, lobby, "bob")
	roomID := createRoom(t, alice, struct{}{})
	owner := joinRoom(t, alice, roomID)
	awaitServerBots(t, owner, "easy")
	guest := joinRoom(t, bob, roomID)
	pickBot(t, owner, 2, "easy")
	pickBot(t, owner, 3, "easy")
	send(t, guest, map[string]any{"type": "set_ready", "ready": true})
	readMessageOfType(t, owner, "player_ready_changed")

	gameServer.mu.Lock()
	gameServer.nextCreateStatus = http.StatusServiceUnavailable
	gameServer.mu.Unlock()
	began, release := gameServer.blockNextCreate()
	var releaseOnce sync.Once
	releaseCreate := func() { releaseOnce.Do(func() { close(release) }) }
	t.Cleanup(releaseCreate)
	send(t, owner, map[string]any{"type": "start_game"})
	select {
	case <-began:
	case <-time.After(5 * time.Second):
		t.Fatal("the start never reached the game server")
	}

	if err := guest.Close(replacedByItsPage, ""); err != nil {
		t.Fatalf("close the guest's socket: %v", err)
	}
	releaseCreate()

	readMessageOfType(t, owner, "error")
	send(t, owner, map[string]any{"type": "change_settings", "table": map[string]any{"timer": "3+5"}})
	seats := seatsOf(readMessageOfType(t, owner, "settings_changed"))
	if diff := cmp.Diff([]any{"alice", "bob", "easy", "easy"}, seats); diff != "" {
		t.Errorf("seats after the failed start (-want +got):\n%s", diff)
	}
	joinRoom(t, bob, roomID)
}

func dialRoomPage(t *testing.T, client *lobbytest.Client, roomID, page string) *websocket.Conn {
	t.Helper()
	ws, status := client.Dial("/ws/rooms/"+roomID+"?page="+page, browserOrigin)
	if ws == nil {
		t.Fatalf("room handshake = %d, want an upgrade", status)
	}

	return ws
}

func TestRoomSocket_WhenAPageLeftBehindComesBack_ShouldLeaveTheTableAndItsGameToTheNewerPage(t *testing.T) {
	gameServer := newFakeGameServer()
	gameServer.runBots("easy")
	lobby := lobbytest.New(t, lobbytest.Options{GameServer: gameServer.handler(), GamesPoll: 10 * time.Millisecond})
	alice := signedIn(t, lobby, "alice")
	roomID := createRoom(t, alice, struct{}{})
	expectLeftBehind := func(when, page string) {
		t.Helper()
		ws := dialRoomPage(t, alice, roomID, page+"&returning")
		if diff := cmp.Diff(refusal("replaced_by_new_connection"), lobbytest.ReadJSON(t, ws)); diff != "" {
			t.Errorf("%s: %s coming back (-want +got):\n%s", when, page, diff)
		}
	}

	phone := dialRoomPage(t, alice, roomID, "phone")
	readMessageOfType(t, phone, "room_joined")
	awaitServerBots(t, phone, "easy")
	readMessageOfType(t, dialRoomPage(t, alice, roomID, "laptop"), "room_joined")
	expectLeftBehind("at the table", "phone")
	laptop := dialRoomPage(t, alice, roomID, "laptop&returning")
	readMessageOfType(t, laptop, "room_joined")

	for seat := 1; seat <= 3; seat++ {
		pickBot(t, laptop, seat, "easy")
	}
	send(t, laptop, map[string]any{"type": "start_game"})
	readMessageOfType(t, laptop, "game_starting")
	expectLeftBehind("in the game", "phone")
	readMessageOfType(t, dialRoomPage(t, alice, roomID, "laptop&returning"), "game_starting")

	if answer := alice.Get("/api/game-session", nil); answer.Status != http.StatusOK {
		t.Fatalf("return to the game = %d, want 200", answer.Status)
	}
	expectLeftBehind("after a return to the game from elsewhere", "laptop")
}

func pickBot(t *testing.T, owner *websocket.Conn, seat int, bot string) {
	t.Helper()
	send(t, owner, map[string]any{"type": "pick_bot", "seat": seat, "bot": bot})
	readMessageOfType(t, owner, "bots_changed")
}

func seatsOf(message map[string]any) []any {
	players, _ := message["players"].([]any)
	seats := make([]any, 0, len(players))
	for _, player := range players {
		seat, _ := player.(map[string]any)
		if seat["is_bot"] == true {
			seats = append(seats, seat["bot"])
		} else {
			seats = append(seats, seat["name"])
		}
	}

	return seats
}

func TestPickBot_WhenTheOwnerPicks_ShouldShowEveryoneTheBotsAndSeatPlayersAroundThem(t *testing.T) {
	lobby := lobbytest.New(t, lobbytest.Options{})
	alice := signedIn(t, lobby, "alice")
	roomID := createRoom(t, alice, struct{}{})
	owner := joinRoom(t, alice, roomID)
	pickBot(t, owner, 1, "hard")
	pickBot(t, owner, 2, "medium")

	guest := joinRoom(t, signedIn(t, lobby, "bob"), roomID)
	if diff := cmp.Diff([]any{"alice", "hard", "medium", "bob"}, seatsOf(readMessageOfType(t, owner, "player_joined"))); diff != "" {
		t.Errorf("seats once bob joined a table with an open seat (-want +got):\n%s", diff)
	}

	send(t, guest, map[string]any{"type": "set_ready", "ready": true})
	readMessageOfType(t, guest, "player_ready_changed")
	send(t, owner, map[string]any{"type": "remove_bot", "seat": 2})
	readMessageOfType(t, owner, "bots_changed")
	changed := readMessageOfType(t, guest, "bots_changed")
	if diff := cmp.Diff([]any{"alice", "hard", nil, "bob"}, seatsOf(changed)); diff != "" {
		t.Errorf("seats the guest sees once a bot is removed (-want +got):\n%s", diff)
	}
	if changed["can_start"] != true {
		t.Error("the guest is no longer ready, want a bot change to keep the ready flags")
	}

	pickBot(t, owner, 2, "easy")
	joinRoom(t, signedIn(t, lobby, "carol"), roomID)
	if diff := cmp.Diff([]any{"alice", "carol", "easy", "bob"}, seatsOf(readMessageOfType(t, guest, "player_joined"))); diff != "" {
		t.Errorf("seats once carol joined a table full of bots (-want +got):\n%s", diff)
	}
}

func TestFollowRoom_WhenTheGuestArrivesFirst_ShouldKeepTheBotsAndTheOtherPlayersSeat(t *testing.T) {
	gameServer := newFakeGameServer()
	gameServer.runBots("easy")
	lobby := lobbytest.New(t, lobbytest.Options{GameServer: gameServer.handler(), GamesPoll: 10 * time.Millisecond})
	standByMedium(t, lobby, lobby.CreateBot(t, "ai-medium"))
	alice := signedIn(t, lobby, "alice")
	bob := signedIn(t, lobby, "bob")
	roomID := createRoom(t, alice, struct{}{})
	owner := joinRoom(t, alice, roomID)
	awaitServerBots(t, owner, "easy")
	guest := joinRoom(t, bob, roomID)
	pickBot(t, owner, 2, "easy")
	pickBot(t, owner, 3, "medium")
	send(t, guest, map[string]any{"type": "set_ready", "ready": true})
	readMessageOfType(t, owner, "player_ready_changed")
	send(t, owner, map[string]any{"type": "start_game"})
	gameID, _ := readMessageOfType(t, owner, "game_starting")["game_id"].(string)
	lobbytest.ReadClose(t, owner)
	gameServer.mu.Lock()
	clear(gameServer.playing)
	gameServer.mu.Unlock()

	followRoom := bob.Get("/games/"+gameID+"/continue", nil).Header.Get("Location")
	first, status := bob.Dial("/ws"+followRoom, browserOrigin)
	if first == nil {
		t.Fatalf("follow room handshake = %d, want an upgrade", status)
	}
	if diff := cmp.Diff([]any{"bob", nil, "easy", "medium"}, seatsOf(readMessageOfType(t, first, "room_joined"))); diff != "" {
		t.Errorf("seats with bob alone (-want +got):\n%s", diff)
	}

	joinRoom(t, alice, strings.TrimPrefix(followRoom, "/rooms/"))
	if diff := cmp.Diff([]any{"bob", "alice", "easy", "medium"}, seatsOf(readMessageOfType(t, first, "player_joined"))); diff != "" {
		t.Errorf("seats once alice follows (-want +got):\n%s", diff)
	}
}

func TestRoomStart_WhenASeatHasNoPick_ShouldBeRefusedAsSeatsChanged(t *testing.T) {
	lobby := lobbytest.New(t, lobbytest.Options{})
	alice := signedIn(t, lobby, "alice")
	owner := joinRoom(t, alice, createRoom(t, alice, struct{}{}))
	pickBot(t, owner, 1, "easy")
	pickBot(t, owner, 2, "easy")

	send(t, owner, map[string]any{"type": "start_game"})

	if got := readMessageOfType(t, owner, "error")["message"]; got != "seats_changed" {
		t.Errorf("start with an open seat answered %v, want seats_changed", got)
	}
}

func TestRoomStart_WhenABotMemberHoldsALevelName_ShouldGiveTheStandbyBotTheNextOne(t *testing.T) {
	gameServer := newFakeGameServer()
	lobby := lobbytest.New(t, lobbytest.Options{GameServer: gameServer.handler()})
	standByMedium(t, lobby, lobby.CreateBot(t, "ai-chekhov"))
	standByMedium(t, lobby, lobby.CreateBot(t, "ai-tolstoy"))
	alice := signedIn(t, lobby, "alice")
	roomID := createRoom(t, alice, struct{}{})
	owner := joinRoom(t, alice, roomID)
	member, status := lobby.NewClient(t).Dial("/ws/rooms/"+roomID, http.Header{"X-Api-Key": {lobby.CreateBot(t, "ai-medium-1")}})
	if member == nil {
		t.Fatalf("bot's room handshake = %d, want an upgrade", status)
	}
	send(t, member, map[string]any{"type": "set_ready", "ready": true})
	readMessageOfType(t, owner, "player_ready_changed")
	pickBot(t, owner, 2, "medium")
	pickBot(t, owner, 3, "medium")

	send(t, owner, map[string]any{"type": "start_game"})
	readMessageOfType(t, owner, "game_starting")

	gameServer.mu.Lock()
	defer gameServer.mu.Unlock()
	var names []string
	for _, p := range gameServer.created[0].Players {
		names = append(names, p.Name)
	}
	if diff := cmp.Diff([]string{"alice", "ai-medium-1", "ai-medium-2", "ai-medium-3"}, names); diff != "" {
		t.Errorf("players sent to the game server (-want +got):\n%s", diff)
	}
}

func TestTestPlay_WhenTheOwnerIsAlone_ShouldStartWithoutBotsAndComeBackToTheTableAsItWas(t *testing.T) {
	gameServer := newFakeGameServer()
	lobby := lobbytest.New(t, lobbytest.Options{GameServer: gameServer.handler()})
	alice := signedIn(t, lobby, "alice")
	bob := signedIn(t, lobby, "bob")
	roomID := createRoom(t, alice, struct{}{})
	owner := joinRoom(t, alice, roomID)
	pickBot(t, owner, 3, "hard")
	guest := joinRoom(t, bob, roomID)
	send(t, guest, map[string]any{"type": "set_ready", "ready": true})
	readMessageOfType(t, owner, "player_ready_changed")

	testPlay := map[string]any{"type": "start_test_play"}
	send(t, owner, testPlay)
	if got := readMessageOfType(t, owner, "error")["message"]; got != "seats_changed" {
		t.Errorf("test play beside a guest answered %v, want seats_changed", got)
	}

	send(t, guest, map[string]any{"type": "leave_room"})
	readMessageOfType(t, owner, "player_left")
	send(t, owner, testPlay)
	gameID, _ := readMessageOfType(t, owner, "game_starting")["game_id"].(string)
	lobbytest.ReadClose(t, owner)

	gameServer.mu.Lock()
	created := gameServer.created
	gameServer.mu.Unlock()
	if len(created) != 1 || !created[0].TestPlay || len(created[0].Players) != 1 || len(created[0].Bots) != 0 {
		t.Errorf("created %+v, want one test game of alice alone", created)
	}

	gameServer.endGames()
	followRoom := alice.Get("/games/"+gameID+"/continue", nil).Header.Get("Location")
	ws, status := alice.Dial("/ws"+followRoom, browserOrigin)
	if ws == nil {
		t.Fatalf("handshake of the follow room %q = %d, want an upgrade", followRoom, status)
	}
	if diff := cmp.Diff([]any{"alice", nil, nil, "hard"}, seatsOf(readMessageOfType(t, ws, "room_joined"))); diff != "" {
		t.Errorf("seats of the table after the test game (-want +got):\n%s", diff)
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
	want := tableOn(standardRules(), map[string]any{"timer": "3+5", "live_delay_minutes": float64(5), "hints": true, "length": "hanchan"})
	if diff := cmp.Diff(want, tableOf(changed)); diff != "" {
		t.Errorf("table the guest is told (-want +got):\n%s", diff)
	}
	if changed["can_start"] != false {
		t.Error("the room can still start, want the guest's ready flag cleared")
	}
}

func TestOwnerRequests_WhenAGuestSendsThem_ShouldBeRefusedAsNotOwner(t *testing.T) {
	lobby := lobbytest.New(t, lobbytest.Options{})
	alice := signedIn(t, lobby, "alice")
	roomID := createRoom(t, alice, struct{}{})
	joinRoom(t, alice, roomID)
	guest := joinRoom(t, signedIn(t, lobby, "bob"), roomID)

	for _, request := range []map[string]any{
		{"type": "change_settings", "table": map[string]any{"hints": false}},
		{"type": "pick_bot", "seat": 2, "bot": "hard"},
	} {
		send(t, guest, request)

		if diff := cmp.Diff(refusal("not_owner"), lobbytest.ReadJSON(t, guest)); diff != "" {
			t.Errorf("answer to the guest's %v (-want +got):\n%s", request["type"], diff)
		}
	}
}

func TestRoomStart_WhenTheTableIsCustomised_ShouldPlayAndFollowWithItsSettings(t *testing.T) {
	gameServer := newFakeGameServer()
	gameServer.runBots("easy")
	lobby := lobbytest.New(t, lobbytest.Options{GameServer: gameServer.handler(), GamesPoll: 10 * time.Millisecond})
	alice := signedIn(t, lobby, "alice")
	table := tableOn(everyRuleChanged(), map[string]any{"timer": "turbo", "live_delay_minutes": float64(0), "hints": false, "length": "tonpusen"})
	owner := joinRoom(t, alice, createRoom(t, alice, map[string]any{"table": table}))
	awaitServerBots(t, owner, "easy")

	for seat := 1; seat <= 3; seat++ {
		pickBot(t, owner, seat, "easy")
	}
	send(t, owner, map[string]any{"type": "start_game"})
	gameID, _ := readMessageOfType(t, owner, "game_starting")["game_id"].(string)

	gameServer.mu.Lock()
	created := gameServer.created[0]
	gameServer.mu.Unlock()
	want := createdGame{Turbo: true, ObserveDelaySeconds: new(0), Hints: new(false), Length: new("tonpusen"), Rules: everyRuleChanged()}
	got := createdGame{
		Turbo: created.Turbo, TurnSeconds: created.TurnSeconds, BankSeconds: created.BankSeconds,
		ObserveDelaySeconds: created.ObserveDelaySeconds, Hints: created.Hints, Length: created.Length, Rules: created.Rules,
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

func awaitRoomGone(t *testing.T, client *lobbytest.Client) {
	t.Helper()
	feed, status := client.Dial("/ws/lobby", browserOrigin)
	if feed == nil {
		t.Fatalf("lobby feed handshake = %d, want an upgrade", status)
	}

	for {
		if readMessageOfType(t, feed, "rooms")["my_room"] == nil {
			return
		}
	}
}

func TestSanmaRoom_WhenOneHumanStartsWithServerBots_ShouldCreateAThreeSeatSanmaGameAndFollowRoom(t *testing.T) {
	gameServer := newFakeGameServer()
	gameServer.runBots("easy")
	lobby := lobbytest.New(t, lobbytest.Options{GameServer: gameServer.handler(), GamesPoll: 10 * time.Millisecond})
	alice := signedIn(t, lobby, "alice")
	owner := joinRoom(t, alice, createRoom(t, alice, map[string]string{"mode": "sanma"}))
	awaitServerBots(t, owner, "easy")
	pickBot(t, owner, 1, "easy")
	pickBot(t, owner, 2, "easy")
	send(t, owner, map[string]any{"type": "start_game"})
	gameID, _ := readMessageOfType(t, owner, "game_starting")["game_id"].(string)

	gameServer.mu.Lock()
	game := gameServer.created[0]
	gameServer.mu.Unlock()
	if game.Mode != "sanma" || len(game.Players) != 1 || len(game.Bots) != 2 || game.Rules != nil {
		t.Errorf("created mode %q with %d players, %d server bots and rules %v, want sanma with 1, 2 and none",
			game.Mode, len(game.Players), len(game.Bots), game.Rules)
	}

	awaitRoomGone(t, alice)
	gameServer.endGames()
	followRoom := alice.Get("/games/"+gameID+"/continue", nil).Header.Get("Location")
	ws, status := alice.Dial("/ws"+followRoom, browserOrigin)
	if ws == nil {
		t.Fatalf("handshake of the follow room %q = %d, want an upgrade", followRoom, status)
	}

	joined := readMessageOfType(t, ws, "room_joined")
	if diff := cmp.Diff([]any{"alice", "easy", "easy"}, seatsOf(joined)); joined["mode"] != "sanma" || diff != "" {
		t.Errorf("follow room has mode %v, want sanma; its seats (-want +got):\n%s", joined["mode"], diff)
	}
}

func TestSanmaRoom_WhenTheOwnerPicksABotForAFourthSeat_ShouldRefuseIt(t *testing.T) {
	lobby := lobbytest.New(t, lobbytest.Options{})
	alice := signedIn(t, lobby, "alice")
	owner := joinRoom(t, alice, createRoom(t, alice, map[string]string{"mode": "sanma"}))

	send(t, owner, map[string]any{"type": "pick_bot", "seat": 3, "bot": "easy"})

	if diff := cmp.Diff(refusal("Invalid message"), lobbytest.ReadJSON(t, owner)); diff != "" {
		t.Errorf("answer to a pick for a fourth seat (-want +got):\n%s", diff)
	}
}

func TestSanmaRoom_WhenABotAccountJoins_ShouldRefuseItAsFull(t *testing.T) {
	lobby := lobbytest.New(t, lobbytest.Options{})
	roomID := createRoom(t, signedIn(t, lobby, "alice"), map[string]string{"mode": "sanma"})

	bot, status := lobby.NewClient(t).Dial("/ws/rooms/"+roomID, http.Header{"X-Api-Key": {lobby.CreateBot(t, "ai-joining")}})
	if bot == nil {
		t.Fatalf("bot's room handshake = %d, want an upgrade", status)
	}
	if diff := cmp.Diff(refusal("room_full"), lobbytest.ReadJSON(t, bot)); diff != "" {
		t.Errorf("bot joining as a member (-want +got):\n%s", diff)
	}
	if code := lobbytest.ReadClose(t, bot); code != 4000 {
		t.Errorf("joining bot's close = %d, want 4000", code)
	}
}

func TestSanmaRoom_WhenBotsOfBothModesStandBy_ShouldCountAndClaimOnlySanmaBots(t *testing.T) {
	gameServer := newFakeGameServer()
	lobby := lobbytest.New(t, lobbytest.Options{GameServer: gameServer.handler()})
	standByMedium(t, lobby, lobby.CreateBot(t, "ai-four-a"))
	lobbytest.ReadJSON(t, standbyAs(t, lobby, lobby.CreateBot(t, "ai-four-b"), "hard"))
	first := standBySanma(t, lobby, "ai-sanma-medium", "medium")
	alice := signedIn(t, lobby, "alice")
	owner := joinRoom(t, alice, createRoom(t, alice, map[string]string{"mode": "sanma"}))

	pickBot(t, owner, 1, "medium")
	pickBot(t, owner, 2, "hard")
	start := map[string]any{"type": "start_game"}
	send(t, owner, start)
	if diff := cmp.Diff(refusal("bots_unavailable"), readMessageOfType(t, owner, "error")); diff != "" {
		t.Errorf("start with one sanma bot idle (-want +got):\n%s", diff)
	}

	second := standBySanma(t, lobby, "ai-sanma-hard", "hard")
	want := map[string]any{"type": "bots_available", "server_bots": []any{}, "bots_available": map[string]any{"easy": float64(0), "medium": float64(1), "hard": float64(1)}}
	if diff := cmp.Diff(want, readMessageOfType(t, owner, "bots_available")); diff != "" {
		t.Errorf("sanma room's free bots (-want +got):\n%s", diff)
	}

	send(t, owner, start)
	readMessageOfType(t, owner, "game_starting")
	for _, bot := range []*websocket.Conn{first, second} {
		readMessageOfType(t, bot, "game_starting")
	}

	gameServer.mu.Lock()
	game := gameServer.created[0]
	gameServer.mu.Unlock()
	if game.Mode != "sanma" || len(game.Players) != 3 || len(game.Bots) != 0 {
		t.Errorf("created mode %q with %d players and %d server bots, want sanma with 3 and 0", game.Mode, len(game.Players), len(game.Bots))
	}
	if idle := lobby.App.Seating().ClaimBots(gameserver.FourPlayer, map[seating.BotLevel]int{seating.BotMedium: 1, seating.BotHard: 1}); len(idle) != 2 {
		t.Errorf("%d four-player bots idle after the sanma start, want 2", len(idle))
	}
}

func awaitServerBots(t *testing.T, ws *websocket.Conn, want ...any) {
	t.Helper()
	for {
		if cmp.Equal(readMessageOfType(t, ws, "bots_available")["server_bots"], any(append([]any{}, want...))) {
			return
		}
	}
}

func TestRoom_WhenTheGameServerRunsSomeLevels_ShouldClaimOnlyTheOthersAndSeeALevelGo(t *testing.T) {
	gameServer := newFakeGameServer()
	gameServer.runBots("easy", "medium")
	lobby := lobbytest.New(t, lobbytest.Options{GameServer: gameServer.handler(), GamesPoll: 10 * time.Millisecond})
	standByMedium(t, lobby, lobby.CreateBot(t, "ai-medium"))
	hard := standbyAs(t, lobby, lobby.CreateBot(t, "ai-hard"), "hard")
	lobbytest.ReadJSON(t, hard)
	alice := signedIn(t, lobby, "alice")
	owner := joinRoom(t, alice, createRoom(t, alice, struct{}{}))
	awaitServerBots(t, owner, "easy", "medium")

	gameServer.runBots("easy")
	awaitServerBots(t, owner, "easy")
	gameServer.runBots("easy", "medium")
	awaitServerBots(t, owner, "easy", "medium")

	pickBot(t, owner, 1, "hard")
	pickBot(t, owner, 2, "medium")
	pickBot(t, owner, 3, "easy")
	send(t, owner, map[string]any{"type": "start_game"})
	readMessageOfType(t, owner, "game_starting")
	readMessageOfType(t, hard, "game_starting")

	gameServer.mu.Lock()
	created := gameServer.created[0]
	gameServer.mu.Unlock()
	if diff := cmp.Diff([]string{"easy", "medium"}, created.Bots); diff != "" || len(created.Players) != 2 {
		t.Errorf("created with %d players, want alice and the hard bot; its bots (-want +got):\n%s", len(created.Players), diff)
	}
	if idle := lobby.App.Seating().ClaimBots(gameserver.FourPlayer, map[seating.BotLevel]int{seating.BotMedium: 1}); len(idle) != 1 {
		t.Error("the idle medium bot was claimed for a level the game server runs")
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
