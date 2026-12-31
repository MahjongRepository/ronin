package server_test

import (
	"bytes"
	"encoding/json"
	"maps"
	"net/http"
	"os"
	"regexp"
	"slices"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/google/go-cmp/cmp"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
	"github.com/MahjongRepository/ronin/backend/game/internal/messaging"
	"github.com/MahjongRepository/ronin/backend/game/internal/server"
	"github.com/MahjongRepository/ronin/backend/game/internal/session"
	"github.com/MahjongRepository/ronin/backend/game/internal/wire"
)

var telegrafGameStatus = regexp.MustCompile(`(?s)name_override = "game_status".*?fieldinclude = \[([^\]]*)\]`)

func telegrafFields(t *testing.T) []string {
	t.Helper()
	conf, err := os.ReadFile("../../../../deploy/config/telegraf.conf")
	if err != nil {
		t.Fatalf("read telegraf.conf: %v", err)
	}

	match := telegrafGameStatus.FindSubmatch(conf)
	if match == nil {
		t.Fatal("telegraf.conf has no game_status fieldinclude")
	}

	var fields []string
	for item := range strings.SplitSeq(string(match[1]), ",") {
		if name := strings.Trim(strings.TrimSpace(item), `"`); name != "" {
			fields = append(fields, name)
		}
	}

	return fields
}

func TestStatus_ShouldCarryTheTelegrafFieldsAndOnlyTheLobbysOthers(t *testing.T) {
	h := newHarness(t)
	stranger := h.dial(testGameID)
	send(t, stranger, passOutsideAGame(wire.Int(1)))
	readUntil(t, stranger, func(m wire.Map) bool { return errorCode(m) == string(messaging.SessionNotInGame) })

	status := h.status()

	var unlisted []string
	listed := telegrafFields(t)
	for _, key := range slices.Sorted(maps.Keys(status)) {
		if !slices.Contains(listed, key) {
			unlisted = append(unlisted, key)
		}
	}
	if want := []string{"capacity_used", "commit", "max_capacity", "status", "version"}; !cmp.Equal(unlisted, want) {
		t.Errorf("/status keys outside the Telegraf allow-list = %v, want %v", unlisted, want)
	}

	for _, field := range listed {
		if _, ok := status[field]; !ok {
			t.Errorf("/status lacks the Telegraf field %s", field)
		}
	}

	startedAt := counter(t, status, "started_at")
	if float64(startedAt) != status["started_at"] || time.Since(time.Unix(int64(startedAt), 0)) > time.Minute {
		t.Errorf("/status started_at = %v, want the process start in whole epoch seconds", status["started_at"])
	}
	if status["loop_lag_max_ms"] != nil {
		t.Errorf("/status loop_lag_max_ms = %v after only a message no game took, want null", status["loop_lag_max_ms"])
	}
}

func TestCreateGame_WhenBodyInvalid_ShouldAnswer400(t *testing.T) {
	alice := gameBody(testGameID, "alice").Players[0]
	twoAlices := gameBody(testGameID, "alice", "bob")
	twoAlices.Players[1].Name = "alice"

	tests := []struct {
		name    string
		body    any
		message string
	}{
		{"not json", "{", "Invalid request body"},
		{"unknown key", map[string]any{"game_id": testGameID, "bots": easyBots(3), "players": []any{alice}, "extra": 1}, "Invalid request body"},
		{"game id with a space", gameBody("game 0001", "alice"), "Invalid request body"},
		{"game id too short", gameBody("abc", "alice"), "Invalid request body"},
		{"a seat nobody fills", map[string]any{"game_id": testGameID, "players": []any{alice}, "bots": easyBots(2)}, "Invalid request body"},
		{"a test game of two players", map[string]any{"game_id": testGameID, "players": gameBody(testGameID, "alice", "bob").Players, "test_play": true}, "Invalid request body"},
		{"a ranked test game", map[string]any{"game_id": testGameID, "players": []any{alice}, "test_play": true, "ranked": true}, "Invalid request body"},
		{"ranked as a string", map[string]any{"game_id": testGameID, "bots": easyBots(3), "players": []any{alice}, "ranked": "true"}, "Invalid request body"},
		{"bots as a string", map[string]any{"game_id": testGameID, "players": []any{alice}, "bots": "easy"}, "Invalid request body"},
		{"fixed seats as a string", map[string]any{"game_id": testGameID, "bots": easyBots(3), "players": []any{alice}, "fixed_seats": "true"}, "Invalid request body"},
		{"turn of zero", map[string]any{"game_id": testGameID, "bots": easyBots(3), "players": []any{alice}, "turn_seconds": 0}, "Invalid request body"},
		{"turbo beside a turn of its own", map[string]any{"game_id": testGameID, "bots": easyBots(3), "players": []any{alice}, "turbo": true, "turn_seconds": 5}, "Invalid request body"},
		{"negative bank", map[string]any{"game_id": testGameID, "bots": easyBots(3), "players": []any{alice}, "bank_seconds": -1}, "Invalid request body"},
		{"observe delay over an hour", map[string]any{"game_id": testGameID, "bots": easyBots(3), "players": []any{alice}, "observe_delay_seconds": 3601}, "Invalid request body"},
		{"hints as a string", map[string]any{"game_id": testGameID, "bots": easyBots(3), "players": []any{alice}, "hints": "true"}, "Invalid request body"},
		{"duplicate names", twoAlices, "Invalid request body"},
		{"player with an unknown key", map[string]any{"game_id": testGameID, "bots": easyBots(3), "players": []any{map[string]any{"name": "alice", "user_id": "user-alice", "game_ticket": alice.Ticket, "seat": 0}}}, "Invalid request body"},
		{"name as a number", map[string]any{"game_id": testGameID, "bots": easyBots(3), "players": []any{map[string]any{"name": 7, "user_id": "user-alice", "game_ticket": alice.Ticket}}}, "Invalid request body"},
		{"unknown character", map[string]any{"game_id": testGameID, "bots": easyBots(3), "players": []any{map[string]any{"name": "alice", "user_id": "user-alice", "game_ticket": alice.Ticket, "character": 3}}}, "Invalid request body"},
		{"unknown mode", map[string]any{"game_id": testGameID, "bots": easyBots(3), "players": []any{alice}, "mode": "tonpusen"}, "Invalid request body"},
		{"unknown length", map[string]any{"game_id": testGameID, "bots": easyBots(3), "players": []any{alice}, "length": "ikkyoku"}, "Invalid request body"},
		{"unknown rule", map[string]any{"game_id": testGameID, "bots": easyBots(3), "players": []any{alice}, "rules": map[string]any{"kiriage": true}}, "Invalid request body"},
		{"a rule's value of another type", map[string]any{"game_id": testGameID, "bots": easyBots(3), "players": []any{alice}, "rules": map[string]any{"tobi": 0}}, "Invalid request body"},
		{"rules that are no object", map[string]any{"game_id": testGameID, "bots": easyBots(3), "players": []any{alice}, "rules": nil}, "Invalid request body"},
		{"rules at a sanma table", map[string]any{"game_id": testGameID, "bots": easyBots(2), "players": []any{alice}, "mode": "sanma", "rules": map[string]any{"tobi": false}}, "Invalid request body"},
		{"sanma with the bots of four seats", map[string]any{"game_id": testGameID, "players": []any{alice}, "bots": easyBots(3), "mode": "sanma"}, "Invalid request body"},
		{"name too long", map[string]any{"game_id": testGameID, "bots": easyBots(3), "players": []any{map[string]any{"name": strings.Repeat("あ", 51), "user_id": "user-alice", "game_ticket": alice.Ticket}}}, "Invalid request body"},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			h := newHarness(t)

			var got answer
			if raw, isRaw := tc.body.(string); isRaw {
				got = h.request(http.MethodPost, "/games", strings.NewReader(raw), internalBearer)
			} else {
				got = h.postGame(tc.body)
			}

			if got.status != http.StatusBadRequest || got.body["error"] != tc.message {
				t.Errorf("POST /games = %d %v, want 400 %q", got.status, got.body, tc.message)
			}
		})
	}
}

func TestPlayingGames_WhenOneFixedSeatGameStartedAndOnePending_ShouldListTheStartedOneEastToNorthAndBothPlayersToTheInternalCallerOnly(t *testing.T) {
	seed, err := engine.ParseSeed(strings.Repeat("ee", engine.SeedBytes))
	if err != nil {
		t.Fatalf("ParseSeed error = %v", err)
	}
	if dealer, _, _ := engine.FirstDealer(seed, play.RulesetRonin4P); dealer.Index() != 3 || engine.SeatPermutation(seed, play.RulesetRonin4P)[0].Index() == 3 {
		t.Fatalf("seed deals from seat %d and shuffles alice to %v, want a dealer the shuffle would not seat her at", dealer.Index(), engine.SeatPermutation(seed, play.RulesetRonin4P)[0])
	}

	h := newHarness(t, withSeed(seed))
	players := gameBody(testGameID, "alice").Players
	players[0].Character = 2
	fixed := map[string]any{
		"game_id": testGameID, "bots": easyBots(3), "players": players, "fixed_seats": true,
		"bank_seconds": 0, "observe_delay_seconds": 0,
	}
	if got := h.postGame(fixed); got.status != http.StatusCreated {
		t.Fatalf("POST /games with fixed seats = %d %v, want 201", got.status, got.body)
	}

	ws := h.joinAlice()
	var started wire.Map
	readUntil(t, ws, func(m wire.Map) bool {
		started = m
		return isGameStarted(m)
	})

	settings, _ := started.Get(wire.KeyTimerSettings)
	if bank, _ := settings.(wire.Map).Get(wire.KeyMaxBankSeconds); bank != wire.Float(0) {
		t.Errorf("game start bank = %v, want the created game's 0", bank)
	}

	seated, _ := started.Get(wire.KeyPlayers)
	characters := map[int]wire.Value{}
	for _, entry := range seated.(wire.Array) {
		player := entry.(wire.Map)
		if character, ok := player.Get(wire.KeyCharacter); ok {
			seat, _ := player.Int(wire.KeySeat)
			characters[seat] = character
		}
	}
	if want := map[int]wire.Value{3: wire.Int(2)}; !maps.Equal(characters, want) {
		t.Errorf("game start characters by seat = %v, want %v", characters, want)
	}

	if got := h.postGame(gameBody("game-0002", "bob")); got.status != http.StatusCreated {
		t.Fatalf("POST /games for the pending game = %d %v, want 201", got.status, got.body)
	}

	listed := h.internal(http.MethodGet, "/games")
	refused := h.get("/games")

	games, _ := listed.body["games"].([]any)
	if len(games) != 1 {
		t.Fatalf("GET /games = %d %v, want the one started game", listed.status, listed.body)
	}

	game, _ := games[0].(map[string]any)
	startedAt, _ := game["started_at"].(float64)
	if age := time.Since(time.UnixMicro(int64(startedAt * 1e6))); age < 0 || age > time.Minute {
		t.Errorf("GET /games started_at = %v, want the start in epoch seconds", game["started_at"])
	}

	delete(game, "started_at")
	want := []any{map[string]any{
		"game_id":               testGameID,
		"game_type":             "hanchan",
		"players":               []any{"alice", "ai-easy-1", "ai-easy-2", "ai-easy-3"},
		"observe_delay_seconds": 0.0,
		"ranked":                false,
		"turbo":                 false,
	}}
	if listed.status != http.StatusOK || !cmp.Equal(games, want) {
		t.Errorf("GET /games = %d %v, want 200 %v", listed.status, listed.body, want)
	}
	if want := []any{"user-alice", "user-bob"}; !cmp.Equal(listed.body["playing_user_ids"], want) {
		t.Errorf("GET /games playing_user_ids = %v, want %v", listed.body["playing_user_ids"], want)
	}
	if got := listed.header.Get("Cache-Control"); got != "no-store" {
		t.Errorf("GET /games Cache-Control = %q, want no-store", got)
	}
	if refused.status != http.StatusUnauthorized || refused.body["error"] != "Unauthorized" {
		t.Errorf("GET /games without the secret = %d %v, want 401", refused.status, refused.body)
	}
}

func TestCreateGame_WhenTheModeIsSanmaAndTheLengthTonpusen_ShouldSeatThreeFromItsFirstDealerAndListThemUnderItsOwnType(t *testing.T) {
	content, err := os.ReadFile(createGamePath)
	if err != nil {
		t.Fatalf("read %s: %v", createGamePath, err)
	}

	var exchange struct {
		Request  json.RawMessage `json:"sanma_request"`
		Response struct {
			Status int            `json:"status"`
			Body   map[string]any `json:"body"`
		} `json:"sanma_response"`
	}
	err = json.Unmarshal(content, &exchange)
	if err != nil {
		t.Fatalf("decode %s: %v", createGamePath, err)
	}

	h := newHarness(t)
	created := h.request(http.MethodPost, "/games", bytes.NewReader(exchange.Request), internalBearer)
	if created.status != exchange.Response.Status || !cmp.Equal(created.body, exchange.Response.Body) {
		t.Fatalf("POST /games with %s's sanma request = %d %v, want its sanma response", createGamePath, created.status, created.body)
	}

	alice, bob := h.dial(testGameID), h.dial(testGameID)
	send(t, alice, joinMessage("ticket-alice"))
	send(t, bob, joinMessage("ticket-bob"))
	var started wire.Map
	readUntil(t, alice, func(m wire.Map) bool {
		started = m
		return isGameStarted(m)
	})

	if gameType, _ := started.Int(wire.KeyGameType); wire.GameType(gameType) != wire.GameTonpusen {
		t.Errorf("game start type = %d, want a tonpusen", gameType)
	}

	dealer, _ := started.Int(wire.KeyDealer)
	if seat, _ := started.Int(wire.KeySeat); seat != dealer {
		t.Errorf("alice, first in fixed order, sits at %d, want the first dealer's seat %d", seat, dealer)
	}

	names := []any{"alice", "ai-easy-1", "bob"}
	games, _ := h.internal(http.MethodGet, "/games").body["games"].([]any)
	if len(games) != 1 {
		t.Fatalf("GET /games = %v, want the one started game", games)
	}
	listed, _ := games[0].(map[string]any)
	if listed["game_type"] != "sanma_tonpusen" || listed["turbo"] != true || !cmp.Equal(listed["players"], any(names)) {
		t.Errorf("GET /games = %v, want a turbo sanma_tonpusen with %v", listed, names)
	}

	seen := readObserved(t, h.dial(testGameID+"/observe"))
	wantPlayers := wire.Array{wire.Str("alice"), wire.Str("ai-easy-1"), wire.Str("bob")}
	if seen.gameType != "sanma_tonpusen" || !cmp.Equal(seen.players, wantPlayers) {
		t.Errorf("observe = %v %v, want sanma_tonpusen with %v", seen.gameType, seen.players, wantPlayers)
	}
}

type steppedClock struct {
	base  time.Time
	shift atomic.Int64
}

func newSteppedClock() *steppedClock {
	return &steppedClock{base: time.Now()}
}

func (c *steppedClock) Now() time.Time {
	return c.base.Add(time.Duration(c.shift.Load()))
}

func (c *steppedClock) AfterFunc(d time.Duration, f func()) func() bool {
	return time.AfterFunc(d, f).Stop
}

func (c *steppedClock) advance(d time.Duration) {
	c.shift.Add(int64(d))
}

func withObserving(clock session.Clock, delay time.Duration) option {
	return func(_ *server.Config, s *session.Config) { s.Clock, s.ObserveDelay = clock, delay }
}

func TestCreateGame_WhenBotsFillTheOpenSeats_ShouldTakeOnlyTheLevelsItLists(t *testing.T) {
	content, err := os.ReadFile(createGamePath)
	if err != nil {
		t.Fatalf("read %s: %v", createGamePath, err)
	}

	var exchange struct {
		Request  json.RawMessage `json:"bots_request"`
		TestPlay json.RawMessage `json:"test_play_request"`
		Ranked   json.RawMessage `json:"ranked_request"`
	}
	err = json.Unmarshal(content, &exchange)
	if err != nil {
		t.Fatalf("decode %s: %v", createGamePath, err)
	}

	botless := newHarness(t, func(_ *server.Config, s *session.Config) { s.Bots = nil })
	if got, isList := botless.internal(http.MethodGet, "/games").body["bot_levels"].([]any); !isList || len(got) != 0 {
		t.Errorf("GET /games bot_levels = %v with no bots, want an empty list", got)
	}

	if got := botless.request(http.MethodPost, "/games", bytes.NewReader(exchange.TestPlay), internalBearer); got.status != http.StatusCreated {
		t.Errorf("POST /games with %s's test play request and no bots run = %d %v, want 201", createGamePath, got.status, got.body)
	}

	h := newHarness(t)
	if got := h.internal(http.MethodGet, "/games").body["bot_levels"]; !cmp.Equal(got, any([]any{"easy"})) {
		t.Errorf("GET /games bot_levels = %v, want easy alone", got)
	}

	body := map[string]any{"game_id": testGameID, "players": gameBody(testGameID, "alice").Players}
	body["bots"] = []string{"easy", "easy", "medium"}
	if got := h.postGame(body); got.status != http.StatusUnprocessableEntity || got.body["error"] != "Bot level not available" {
		t.Errorf("POST /games with a level the server lacks = %d %v, want 422", got.status, got.body)
	}

	if got := h.request(http.MethodPost, "/games", bytes.NewReader(exchange.Request), internalBearer); got.status != http.StatusCreated {
		t.Errorf("POST /games with %s's bots request = %d %v, want 201", createGamePath, got.status, got.body)
	}

	if got := newHarness(t).request(http.MethodPost, "/games", bytes.NewReader(exchange.Ranked), internalBearer); got.status != http.StatusCreated {
		t.Errorf("POST /games with %s's ranked request = %d %v, want 201", createGamePath, got.status, got.body)
	}
}

func TestCreateGame_WhenABotWindNamesNoSeatOfItsOwn_ShouldAnswer400(t *testing.T) {
	h := newHarness(t)
	for name, change := range map[string]map[string]any{
		"seats drawn by the game": {"fixed_seats": false},
		"a wind for one bot only": {"bot_winds": []int{0}},
		"two bots at one wind":    {"bot_winds": []int{1, 1}},
		"a fifth wind":            {"bot_winds": []int{1, 4}},
	} {
		body := map[string]any{
			"game_id": testGameID, "players": gameBody(testGameID, "alice", "bob").Players,
			"bots": []string{"easy", "easy"}, "bot_winds": []int{0, 1}, "fixed_seats": true,
		}
		maps.Copy(body, change)
		if got := h.postGame(body); got.status != http.StatusBadRequest {
			t.Errorf("%s: POST /games = %d %v, want 400", name, got.status, got.body)
		}
	}
}

func TestCreateGame_WhenAPlayerIsAlreadyPlaying_ShouldAnswer409(t *testing.T) {
	h := newHarness(t)
	h.create("alice")

	got := h.postGame(gameBody("game-0002", "alice"))
	if got.status != http.StatusConflict || got.body["error"] != "Player already in a game" {
		t.Errorf("POST /games = %d %v, want 409 for the playing player", got.status, got.body)
	}

	reused := gameBody("game-0003", "bob")
	reused.Players[0].Ticket = ticketFor(testGameID, "alice")
	if got = h.postGame(reused); got.status != http.StatusConflict {
		t.Errorf("POST /games with a ticket bound to a live game = %d %v, want 409", got.status, got.body)
	}
}

func TestCreateGame_WhenAtCapacity_ShouldAnswer503(t *testing.T) {
	h := newHarness(t, withCapacity(1))
	h.create("alice")

	got := h.postGame(gameBody("game-0002", "bob"))
	if got.status != http.StatusServiceUnavailable || got.body["error"] != "Server at capacity" {
		t.Errorf("POST /games = %d %v, want 503", got.status, got.body)
	}
}

func TestCreateGame_WhenBodyOversized_ShouldAnswer413(t *testing.T) {
	h := newHarness(t)

	got := h.request(http.MethodPost, "/games", bytes.NewReader(bytes.Repeat([]byte(" "), 4097)), internalBearer)
	if got.status != http.StatusRequestEntityTooLarge {
		t.Errorf("POST /games status = %d, want 413", got.status)
	}
}

func TestWithdrawGame_WhenNobodyJoined_ShouldAnswer204AndRefuseTheID(t *testing.T) {
	h := newHarness(t)
	h.create("alice")

	got := h.internal(http.MethodDelete, "/games/"+testGameID)
	if got.status != http.StatusNoContent {
		t.Errorf("DELETE /games/%s status = %d, want 204", testGameID, got.status)
	}
	if again := h.postGame(gameBody(testGameID, "alice")); again.status != http.StatusConflict {
		t.Errorf("POST /games after the withdrawal = %d, want 409", again.status)
	}
}

func TestCreateGame_WhenCallerLacksTheInternalSecret_ShouldAnswer401(t *testing.T) {
	h := newHarness(t)
	raw, err := json.Marshal(gameBody(testGameID, "alice"))
	if err != nil {
		t.Fatal(err)
	}

	got := h.request(http.MethodPost, "/games", bytes.NewReader(raw), nil)
	if got.status != http.StatusUnauthorized {
		t.Errorf("POST /games status = %d, want 401", got.status)
	}
	if counter(t, h.status(), "pending_games") != 0 {
		t.Error("an unauthorized creation made a game")
	}
}

func TestWithdrawGame_WhenCallerLacksTheInternalSecret_ShouldAnswer401(t *testing.T) {
	h := newHarness(t)
	h.create("alice")

	got := h.request(http.MethodDelete, "/games/"+testGameID, nil, map[string]string{"Authorization": "Bearer wrong"})
	if got.status != http.StatusUnauthorized {
		t.Errorf("DELETE /games/%s status = %d, want 401", testGameID, got.status)
	}
	if counter(t, h.status(), "pending_games") != 1 {
		t.Error("an unauthorized withdrawal dropped the game")
	}
}

func TestPlayerGameSession_WhenTheLobbysCommittedCreationMadeTheGame_ShouldAnswerTheTicketUncached(t *testing.T) {
	content, err := os.ReadFile(createGamePath)
	if err != nil {
		t.Fatalf("read %s: %v", createGamePath, err)
	}

	var exchange struct {
		Request  json.RawMessage `json:"request"`
		Response struct {
			Status int            `json:"status"`
			Body   map[string]any `json:"body"`
		} `json:"response"`
		GameSession struct {
			UserID string         `json:"user_id"`
			Status int            `json:"status"`
			Body   map[string]any `json:"body"`
		} `json:"game_session"`
	}
	err = json.Unmarshal(content, &exchange)
	if err != nil {
		t.Fatalf("decode %s: %v", createGamePath, err)
	}

	h := newHarness(t)
	created := h.request(http.MethodPost, "/games", bytes.NewReader(exchange.Request), internalBearer)
	if created.status != exchange.Response.Status || !cmp.Equal(created.body, exchange.Response.Body) {
		t.Fatalf("POST /games with %s = %d %v, want its response", createGamePath, created.status, created.body)
	}

	got := h.internal(http.MethodGet, "/players/"+exchange.GameSession.UserID+"/game-session")
	if got.status != exchange.GameSession.Status || !cmp.Equal(got.body, exchange.GameSession.Body) {
		t.Errorf("GET game-session = %d %v, want %s's %d %v", got.status, got.body, createGamePath, exchange.GameSession.Status, exchange.GameSession.Body)
	}
	if got.header.Get("Cache-Control") != "no-store" {
		t.Errorf("GET game-session Cache-Control = %q, want no-store", got.header.Get("Cache-Control"))
	}
}

func TestPlayerGameSession_WhenCallerLacksTheInternalSecret_ShouldAnswer401WithoutTheTicket(t *testing.T) {
	h := newHarness(t)
	h.create("alice")

	got := h.get("/players/user-alice/game-session")
	if got.status != http.StatusUnauthorized || got.body["game_ticket"] != nil {
		t.Errorf("GET game-session = %d %v, want 401 without a ticket", got.status, got.body)
	}
	if got.header.Get("Cache-Control") != "no-store" {
		t.Errorf("GET game-session Cache-Control = %q, want no-store", got.header.Get("Cache-Control"))
	}
}

func TestCORS_WhenPreflightComesFromAForeignOrigin_ShouldAnswer400(t *testing.T) {
	h := newHarness(t)

	got := h.request(http.MethodOptions, "/games", nil, map[string]string{
		"Origin": "http://evil.test", "Access-Control-Request-Method": http.MethodPost,
	})

	if got.status != http.StatusBadRequest || got.header.Get("Access-Control-Allow-Origin") != "" {
		t.Errorf("preflight = %d %v, want 400 with no allowed origin", got.status, got.header)
	}
}

func TestCreateGame_WhenTheLobbySendsVariedRules_ShouldStartUnderThemAndNameThemToThePlayers(t *testing.T) {
	h := newHarness(t)
	body := map[string]any{
		"game_id": testGameID, "bots": easyBots(3), "players": gameBody(testGameID, "alice").Players,
		"rules": map[string]any{"starting_score": 28500, "uma": "20/10", "tobi": false},
	}
	if created := h.postGame(body); created.status != http.StatusCreated {
		t.Fatalf("POST /games = %d %v, want 201", created.status, created.body)
	}

	alice := h.dial(testGameID)
	send(t, alice, joinMessage(ticketFor(testGameID, "alice")))
	var started wire.Map
	readUntil(t, alice, func(m wire.Map) bool {
		started = m
		return isGameStarted(m)
	})

	again := h.dial(testGameID)
	send(t, again, reconnectMessage(ticketFor(testGameID, "alice")))
	var snapshot wire.Map
	readUntil(t, again, func(m wire.Map) bool {
		snapshot = m
		return sessionType(m) == "game_reconnected"
	})

	want := wire.Array{
		wire.Array{wire.Str("starting_score"), wire.Int(28500)}, wire.Array{wire.Str("tobi"), wire.Bool(false)},
	}
	for name, message := range map[string]wire.Map{"game start": started, "snapshot": snapshot} {
		changes, _ := message.Get(wire.KeyRuleChanges)
		if diff := cmp.Diff(wire.Value(want), changes); diff != "" {
			t.Errorf("rules the %s names (-want +got):\n%s", name, diff)
		}
	}
}
