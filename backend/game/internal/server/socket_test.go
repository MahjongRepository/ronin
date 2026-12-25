package server_test

import (
	"bytes"
	"context"
	"errors"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"
	"github.com/google/go-cmp/cmp"

	"github.com/MahjongRepository/ronin/backend/game/internal/messaging"
	"github.com/MahjongRepository/ronin/backend/game/internal/server"
	"github.com/MahjongRepository/ronin/backend/game/internal/wire"
)

var undecodable = []byte{0xff, 0xff, 0xff}

func TestSocket_WhenGameIDInvalid_ShouldRefuseTheHandshake(t *testing.T) {
	h := newHarness(t)

	got := h.get("/ws/bad%20id!")
	if got.status != http.StatusForbidden {
		t.Errorf("GET /ws/bad id! status = %d, want 403 before any upgrade", got.status)
	}
}

func TestSocket_WhenJoinTicketUnknown_ShouldRefuseIt(t *testing.T) {
	h := newHarness(t)
	h.create("alice")
	ws := h.dial(testGameID)

	send(t, ws, joinMessage("not-a-ticket-of-this-server"))
	if got := readMessage(t, ws); errorCode(got) != string(messaging.SessionJoinGameNoSession) {
		t.Errorf("answer to an unknown ticket = %v, want join_game_no_session", got)
	}
}

func TestSocket_WhenTicketNamesAnotherGame_ShouldRefuseIt(t *testing.T) {
	clock := newSteppedClock()
	h := newHarness(t, withObserving(clock, time.Minute))
	h.create("alice")
	h.postGame(gameBody("game-0002", "bob"))
	ws := h.dial("game-0002")

	send(t, ws, joinMessage(ticketFor(testGameID, "alice")))
	if got := readMessage(t, ws); errorCode(got) != string(messaging.SessionReconnectGameMismatch) {
		t.Errorf("answer to another game's ticket = %v, want reconnect_game_mismatch", got)
	}

	clock.advance(24*time.Hour + time.Second)
	own := h.dial(testGameID)
	send(t, own, joinMessage(ticketFor(testGameID, "alice")))
	if got := readMessage(t, own); errorCode(got) != string(messaging.SessionInvalidTicket) {
		t.Errorf("answer to a ticket past its 24 h = %v, want invalid_ticket", got)
	}
}

func TestSocket_WhenPingSent_ShouldPongWithoutRouting(t *testing.T) {
	h := newHarness(t)
	ws := h.dial(testGameID)

	send(t, ws, typed(messaging.ClientPing))
	if got := readMessage(t, ws); !cmp.Equal(got, messaging.Pong(noWaitID())) {
		t.Errorf("answer to an untagged ping = %v, want %v", got, messaging.Pong(noWaitID()))
	}

	send(t, ws, append(typed(messaging.ClientPing), wire.Field{Key: wire.KeyPingID, Value: wire.Int(7)}))
	if got := readMessage(t, ws); !cmp.Equal(got, messaging.Pong(some(7))) {
		t.Errorf("answer to a tagged ping = %v, want %v", got, messaging.Pong(some(7)))
	}

	status := h.status()
	if got := []int{counter(t, status, "messages_in"), counter(t, status, "handled_messages")}; !cmp.Equal(got, []int{2, 0}) {
		t.Errorf("/status messages_in, handled_messages = %v, want [2 0]", got)
	}

	send(t, ws, append(typed(messaging.ClientPing), wire.Field{Key: wire.KeyPingID, Value: wire.Str("7")}))
	if got := readMessage(t, ws); errorCode(got) != string(messaging.SessionInvalidMessage) {
		t.Errorf("answer to a mistyped ping id = %v, want invalid_message", got)
	}
}

func TestSocket_WhenMessageInvalid_ShouldAnswerInvalidMessageWithoutItsInput(t *testing.T) {
	h := newHarness(t)
	ws := h.dial(testGameID)

	send(t, ws, passOutsideAGame(wire.Str("secret-input")))
	want := messaging.SessionError(messaging.SessionInvalidMessage, "Invalid message", noWaitID())
	if got := readMessage(t, ws); !cmp.Equal(got, want) {
		t.Errorf("answer to an invalid message = %v, want %v", got, want)
	}
	if strings.Contains(h.logs.String(), "secret-input") {
		t.Error("the server logged the invalid message's input")
	}
	if malformed := counter(t, h.status(), "malformed_messages"); malformed != 1 {
		t.Errorf("/status malformed_messages = %d, want 1", malformed)
	}
}

func TestSocket_WhenFramesUndecodable_ShouldAnswerInvalidMessageAndKeepTheConnection(t *testing.T) {
	h := newHarness(t)
	h.create("alice")
	ws := h.dial(testGameID)

	sendRaw(t, ws, undecodable)
	binary := readMessage(t, ws)
	err := ws.Write(t.Context(), websocket.MessageText, []byte("not a binary frame"))
	if err != nil {
		t.Fatalf("write text frame: %v", err)
	}

	text := readMessage(t, ws)
	send(t, ws, joinMessage(ticketFor(testGameID, "alice")))

	if errorCode(binary) != "invalid_message" || errorCode(text) != "invalid_message" {
		t.Errorf("answers to undecodable frames = %v, %v, want invalid_message", binary, text)
	}
	if joined := readMessage(t, ws); sessionType(joined) != "game_joined" {
		t.Errorf("answer to the join after them = %v, want game_joined", joined)
	}
	if malformed := counter(t, h.status(), "malformed_messages"); malformed != 2 {
		t.Errorf("/status malformed_messages = %d, want 2", malformed)
	}
}

func TestSocket_WhenDecodeErrorsHitTheLimit_ShouldCloseWith4004(t *testing.T) {
	h := newHarness(t, withSocket(func(c *server.SocketConfig) { c.MaxDecodeErrors = 3 }))
	ws := h.dial(testGameID)

	for range 3 {
		sendRaw(t, ws, undecodable)
	}

	closed := readClose(t, ws)
	if closed.Code != 4004 || closed.Reason != "too_many_decode_errors" {
		t.Errorf("close = %d %q, want 4004 too_many_decode_errors", closed.Code, closed.Reason)
	}

	eventually(t, func() bool { return counter(t, h.status(), "closes_4004") == 1 })
}

func TestSocket_WhenAValidMessageFollowsDecodeErrors_ShouldResetTheStrikes(t *testing.T) {
	h := newHarness(t, withSocket(func(c *server.SocketConfig) { c.MaxDecodeErrors = 3 }))
	ws := h.dial(testGameID)

	for _, frame := range [][]byte{undecodable, undecodable, nil, undecodable, undecodable} {
		if frame == nil {
			send(t, ws, passOutsideAGame(wire.Int(0)))
		} else {
			sendRaw(t, ws, frame)
		}
		readMessage(t, ws)
	}

	send(t, ws, typed(messaging.ClientPing))

	if got := readMessage(t, ws); sessionType(got) != "pong" {
		t.Errorf("answer after four strikes split by a valid message = %v, want pong", got)
	}
}

func TestSocket_WhenTheBurstIsSpent_ShouldAnswerRateLimitedNamingTheWaitID(t *testing.T) {
	h := newHarness(t, withSocket(func(c *server.SocketConfig) { c.Rate, c.Burst = 0, 2 }))
	ws := h.dial(testGameID)
	sendRaw(t, ws, undecodable)
	readMessage(t, ws)
	send(t, ws, passOutsideAGame(wire.Int(0)))
	readMessage(t, ws)

	send(t, ws, passOutsideAGame(wire.Int(7)))
	named := readMessage(t, ws)
	send(t, ws, passOutsideAGame(wire.Str("7")))
	unnamed := readMessage(t, ws)

	wantNamed := messaging.SessionError(messaging.SessionRateLimited, "Too many messages", some(7))
	wantUnnamed := messaging.SessionError(messaging.SessionRateLimited, "Too many messages", noWaitID())
	if !cmp.Equal(named, wantNamed) || !cmp.Equal(unnamed, wantUnnamed) {
		t.Errorf("rate-limited answers = %v, %v, want %v, %v", named, unnamed, wantNamed, wantUnnamed)
	}
	if limited := counter(t, h.status(), "rate_limited_messages"); limited != 2 {
		t.Errorf("/status rate_limited_messages = %d, want 2", limited)
	}
}

func TestSocket_WhenUndecodableFramesArriveOverBudget_ShouldDropTheirRepliesAndClose(t *testing.T) {
	h := newHarness(t, withSocket(func(c *server.SocketConfig) { c.Rate, c.Burst, c.MaxDecodeErrors = 0, 2, 4 }))
	ws := h.dial(testGameID)
	for range 2 {
		send(t, ws, passOutsideAGame(wire.Int(0)))
		readMessage(t, ws)
	}

	for range 4 {
		sendRaw(t, ws, undecodable)
	}

	if closed := readClose(t, ws); closed.Code != 4004 {
		t.Errorf("the first frame after the budget = close %d, want no reply and 4004", closed.Code)
	}

	status := h.status()
	if got := []int{counter(t, status, "malformed_messages"), counter(t, status, "rate_limited_messages")}; !cmp.Equal(got, []int{4, 4}) {
		t.Errorf("/status malformed, rate_limited = %v, want [4 4]", got)
	}
}

func TestSocket_WhenTheResyncBudgetIsSpent_ShouldAnswerRateLimited(t *testing.T) {
	h := newHarness(t, withSocket(func(c *server.SocketConfig) { c.ResyncRate, c.ResyncBurst = 0, 1 }))
	ws := h.dial(testGameID)
	send(t, ws, typed(messaging.ClientResync))
	first := readMessage(t, ws)

	send(t, ws, typed(messaging.ClientResync))
	want := messaging.SessionError(messaging.SessionRateLimited, "Too many resync requests", noWaitID())
	if errorCode(first) != string(messaging.SessionNotInGame) {
		t.Errorf("answer to the first resync = %v, want not_in_game from the session", first)
	}
	if got := readMessage(t, ws); !cmp.Equal(got, want) {
		t.Errorf("answer to the second resync = %v, want %v", got, want)
	}
}

func freezeReport(millis int) wire.Map {
	return append(typed(messaging.ClientFreeze),
		wire.Field{Key: wire.KeyFreezeCause, Value: wire.Str("network")},
		wire.Field{Key: wire.KeyFreezeMillis, Value: wire.Int(millis)},
		wire.Field{Key: wire.KeyFreezeOutcome, Value: wire.Str("reconnected")},
		wire.Field{Key: wire.KeyFreezesOmitted, Value: wire.Int(0)},
		wire.Field{Key: wire.KeyFreezeEndedAgo, Value: wire.Int(60_000)},
		wire.Field{Key: wire.KeyFreezeLink, Value: wire.Str("one_way")},
	)
}

func TestSocket_WhenFreezesAreReported_ShouldLogTheSeatedOnesWithinTheirBudgetAndAnswerNone(t *testing.T) {
	h := newHarness(t, withSocket(func(c *server.SocketConfig) { c.FreezeRate, c.FreezeBurst = 0, 2 }))
	h.create("alice")
	seatless := h.dial(testGameID)
	send(t, seatless, freezeReport(3000))
	send(t, seatless, typed(messaging.ClientPing))
	if got := readMessage(t, seatless); sessionType(got) != "pong" {
		t.Errorf("answer to a seatless report = %v, want none before the pong", got)
	}
	ws := h.joinAlice()
	readUntil(t, ws, isGameStarted)

	send(t, ws, freezeReport(9200))
	send(t, ws, freezeReport(0))
	for range 50 {
		send(t, ws, freezeReport(0))
	}
	send(t, ws, freezeReport(9300))
	send(t, ws, append(typed(messaging.ClientPing), wire.Field{Key: wire.KeyPingID, Value: wire.Int(1)}))

	refusals := 0
	readUntil(t, ws, func(m wire.Map) bool {
		if errorCode(m) != "" {
			refusals++
		}
		return sessionType(m) == "pong"
	})
	if refusals != 1 {
		t.Errorf("reports got %d errors, want one for the malformed report within the budget", refusals)
	}

	h.shutdown()
	logs := h.logs.String()
	if frozen, invalid := strings.Count(logs, "client froze"), strings.Count(logs, "invalid message"); frozen != 1 || invalid != 1 {
		t.Errorf("logged %d freezes and %d invalid messages, want 1 and 1", frozen, invalid)
	}

	for line := range strings.Lines(logs) {
		if !strings.Contains(line, "client froze") {
			continue
		}

		for _, field := range []string{
			"level=INFO", "game_id=" + testGameID, "connection_id=", "seat=", "player_name=alice",
			"cause=network", "link=one_way", "duration_ms=9200", "outcome=reconnected",
			"began_at=20", "ended_ago_ms=60000", "told_late=true", "on_earlier_connection=true",
		} {
			if !strings.Contains(line, field) {
				t.Errorf("freeze line %q names no %s", line, field)
			}
		}
	}
}

func TestSocket_WhenAFrameIsOversized_ShouldCloseWith1009(t *testing.T) {
	h := newHarness(t)
	ws := h.dial(testGameID)

	sendRaw(t, ws, bytes.Repeat([]byte{0}, wire.MaxMessageBytes+1))
	if closed := readClose(t, ws); closed.Code != websocket.StatusMessageTooBig {
		t.Errorf("close = %d, want %d", closed.Code, websocket.StatusMessageTooBig)
	}
}

func TestSocket_WhenTheParticipantReconnects_ShouldCloseTheOldSocketWith4002(t *testing.T) {
	h := newHarness(t)
	h.create("alice")
	old := h.joinAlice()
	readUntil(t, old, isGameStarted)
	fresh := h.dial(testGameID)

	send(t, fresh, reconnectMessage(ticketFor(testGameID, "alice")))

	readUntil(t, fresh, func(m wire.Map) bool { return sessionType(m) == "game_reconnected" })
	if closed := readClose(t, old); closed.Code != 4002 {
		t.Errorf("old socket close = %d, want 4002", closed.Code)
	}
}

func TestSocket_WhenThePeerStopsAnsweringPings_ShouldDropItAsADisconnect(t *testing.T) {
	h := newHarness(t, withSocket(func(c *server.SocketConfig) { c.PingInterval, c.PingTimeout = 20*time.Millisecond, 20*time.Millisecond }))
	h.create("alice")
	h.joinAlice()

	eventually(t, func() bool {
		return h.get("/players/user-alice").status == http.StatusNotFound && counter(t, h.status(), "connections") == 0
	})

	h.shutdown()
	for line := range strings.Lines(h.logs.String()) {
		if strings.Contains(line, "player left game") {
			for _, field := range []string{"game_id=" + testGameID, "seat=", "player_name=alice", "drop_reason=ping_timeout", "silent_ms="} {
				if !strings.Contains(line, field) {
					t.Errorf("drop line %q names no %s", line, field)
				}
			}
			return
		}
	}
	t.Error("no line says that the player left")
}

func TestSocket_WhenTheRequestContextEndsOnAnIdleSocket_ShouldDropItWithoutAClose(t *testing.T) {
	h := newHarness(t)
	requests, endRequests := context.WithCancel(context.Background())
	defer endRequests()
	idle := httptest.NewUnstartedServer(h.srv.Handler())
	idle.Config.BaseContext = func(net.Listener) context.Context { return requests }
	idle.Start()
	defer idle.Close()
	ws, _, err := websocket.Dial(t.Context(), "ws"+strings.TrimPrefix(idle.URL, "http")+"/ws/"+testGameID, &websocket.DialOptions{ //nolint:bodyclose // websocket.Dial closes the response body itself
		HTTPClient: idle.Client(),
	})
	if err != nil {
		t.Fatalf("dial: %v", err)
	}
	defer func() { _ = ws.CloseNow() }()
	send(t, ws, typed(messaging.ClientPing))
	readMessage(t, ws)

	endRequests()

	_, err = read(t, ws)
	if err == nil || errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("read after the request context ended = %v, want the socket dropped", err)
	}
	if code := websocket.CloseStatus(err); code != -1 {
		t.Errorf("close = %d, want the socket dropped without a close frame", code)
	}
}
