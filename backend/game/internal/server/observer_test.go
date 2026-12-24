package server_test

import (
	"net/http"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
	"github.com/MahjongRepository/ronin/backend/game/internal/messaging"
	"github.com/MahjongRepository/ronin/backend/game/internal/server"
	"github.com/MahjongRepository/ronin/backend/game/internal/session"
	"github.com/MahjongRepository/ronin/backend/game/internal/wire"
	"github.com/MahjongRepository/ronin/backend/internal/character"
)

type observed struct {
	gameType wire.Str
	players  wire.Array
	next     int
	ended    bool
	records  []wire.Map
	stickers wire.Array
}

func withLiveObserving() option {
	return withObserving(session.SystemClock(), time.Nanosecond)
}

func withStartNeverConfirmed() option {
	return func(_ *server.Config, s *session.Config) { s.Timing.GameStartConfirm = time.Hour }
}

func fieldOf[V wire.Value](t *testing.T, fields wire.StrMap, key string) V {
	t.Helper()
	raw, _ := fields.Get(key)
	value, ok := raw.(V)
	if !ok {
		t.Fatalf("observe message %s = %v of type %T", key, raw, raw)
	}

	return value
}

func readObserved(t *testing.T, ws *websocket.Conn) observed {
	t.Helper()
	_, data, err := ws.Read(t.Context())
	if err != nil {
		t.Fatalf("read the observe socket: %v", err)
	}

	fields, err := wire.DecodeStrMap(data)
	if err != nil {
		t.Fatalf("decode an observe message: %v", err)
	}

	var records []wire.Map
	if content := fieldOf[wire.Bin](t, fields, "records"); len(content) > 0 {
		records, err = wire.DecodeRecords(content)
		if err != nil {
			t.Fatalf("decode the observed records: %v", err)
		}
	}

	return observed{
		gameType: fieldOf[wire.Str](t, fields, "game_type"),
		players:  fieldOf[wire.Array](t, fields, "players"),
		next:     int(fieldOf[wire.Int](t, fields, "next")),
		ended:    bool(fieldOf[wire.Bool](t, fields, "ended")),
		records:  records,
		stickers: fieldOf[wire.Array](t, fields, "stickers"),
	}
}

func readObservedNews(t *testing.T, ws *websocket.Conn) observed {
	t.Helper()
	for {
		seen := readObserved(t, ws)
		if len(seen.records) > 0 || len(seen.stickers) > 0 || seen.ended {
			return seen
		}
	}
}

func versionRecords(records []wire.Map) int {
	count := 0
	for _, record := range records {
		if _, ok := record.Get(wire.KeyReplayVersion); ok {
			count++
		}
	}

	return count
}

func holdsAny(records []wire.Map, keys ...wire.Key) bool {
	return slices.ContainsFunc(records, func(record wire.Map) bool {
		return slices.ContainsFunc(keys, func(key wire.Key) bool {
			_, ok := record.Get(key)
			return ok
		})
	})
}

func TestObserver_WhenTheGameIsLive_ShouldPushEachEventOnceVersionedWithoutSeedWallOrSalt(t *testing.T) {
	seed, err := engine.ParseSeed(strings.Repeat("ee", engine.SeedBytes))
	if err != nil {
		t.Fatalf("ParseSeed error = %v", err)
	}

	h := newHarness(t, withSeed(seed), withLiveObserving(), withStartNeverConfirmed())
	h.create("alice", "bob")
	alice, bob := h.joinAlice(), h.dial(testGameID)
	send(t, bob, joinMessage(ticketFor(testGameID, "bob")))
	readUntil(t, alice, isGameStarted)

	ws := h.dial(testGameID + "/observe")
	first := readObservedNews(t, ws)
	if len(first.records) < 2 || versionRecords(first.records) != 1 || versionRecords(first.records[:1]) != 1 ||
		!isGameStarted(first.records[1]) || first.next != len(first.records)-1 {
		t.Fatalf("first message = %v, next %d, want the version record and then the start", first.records, first.next)
	}

	_ = bob.Close(websocket.StatusNormalClosure, "")
	left := readObservedNews(t, ws)
	if len(left.records) != 1 || versionRecords(left.records) != 0 || left.next != first.next+1 {
		t.Errorf("message after bob left = %v, next %d, want his leave alone", left.records, left.next)
	}
	shown := slices.Concat(first.records, left.records)
	if holdsAny(shown, wire.KeySeed, wire.KeyWall, wire.KeyWallSalt) || !holdsAny(shown, wire.KeyWallHash) {
		t.Errorf("observed records = %v, want the deal's wall hash and no seed, wall or salt", shown)
	}

	send(t, alice, wire.Map{
		{Key: wire.KeyEventType, Value: wire.Int(messaging.ClientSticker)},
		{Key: wire.KeySticker, Value: wire.Int(2)},
	})
	stuck := readObservedNews(t, ws)
	if len(stuck.records) != 0 || len(stuck.stickers) != 1 || stuck.next != left.next+1 {
		t.Fatalf("message with the sticker = %d records, stickers %v, next %d, want it alone", len(stuck.records), stuck.stickers, stuck.next)
	}

	sticker, _ := stuck.stickers[0].(wire.StrMap)
	got := [3]wire.Int{
		fieldOf[wire.Int](t, sticker, "seat"), fieldOf[wire.Int](t, sticker, "character"), fieldOf[wire.Int](t, sticker, "sticker"),
	}
	if want := [3]wire.Int{wire.Int(engine.SeatPermutation(seed, play.RulesetRonin4P)[0].Index()), wire.Int(character.Yuki), 2}; got != want {
		t.Errorf("sticker seat, character and number = %v, want %v", got, want)
	}
	if age := fieldOf[wire.Int](t, sticker, "age_ms"); age < 0 {
		t.Errorf("sticker age_ms = %d, want none below 0", age)
	}

	back := readObservedNews(t, h.dial(testGameID+"/observe?from=1"))
	if versionRecords(back.records) != 0 || back.next != stuck.next || len(back.records) != left.next-1 {
		t.Errorf("a spectator back at 1 got %v, next %d, want the records after it unversioned", back.records, back.next)
	}
}

func TestObserver_WhenTheGameIsNotObserved_ShouldCloseWithItsOwnCode(t *testing.T) {
	h := newHarness(t)

	if got := readClose(t, h.dial(testGameID+"/observe")); got.Code != 4010 {
		t.Errorf("close = %d %q, want 4010, which tells a spectator not to come back", got.Code, got.Reason)
	}
	if got := h.get("/ws/" + testGameID + "/observe?from=-1"); got.status != http.StatusBadRequest {
		t.Errorf("observe from -1 = %d, want 400", got.status)
	}
}

func TestObserver_WhenTheGameEnds_ShouldShowTheEndAndClose(t *testing.T) {
	h := newHarness(t, withLiveObserving())
	h.create("alice")
	alice := h.joinAlice()
	readUntil(t, alice, isGameStarted)
	ws := h.dial(testGameID + "/observe")

	_ = alice.Close(websocket.StatusNormalClosure, "")
	for !readObserved(t, ws).ended {
		continue
	}

	if got := readClose(t, ws); got.Code != websocket.StatusNormalClosure {
		t.Errorf("close after the end = %d, want 1000", got.Code)
	}
}

func TestShutdown_WhenASpectatorWatches_ShouldCloseItsSocket(t *testing.T) {
	h := newHarness(t)
	h.create("alice")
	readUntil(t, h.joinAlice(), isGameStarted)
	ws := h.dial(testGameID + "/observe")
	readObserved(t, ws)
	closed := awaitClose(t, ws)

	h.shutdown()
	if code := websocket.CloseStatus(<-closed); code != websocket.StatusServiceRestart {
		t.Errorf("close = %d, want 1012", code)
	}
}

func TestObserver_WhenItSendsAMessage_ShouldCloseAtOnce(t *testing.T) {
	h := newHarness(t)
	h.create("alice")
	readUntil(t, h.joinAlice(), isGameStarted)
	ws := h.dial(testGameID + "/observe")
	readObserved(t, ws)

	sendRaw(t, ws, undecodable)
	if got := readClose(t, ws); got.Code != websocket.StatusPolicyViolation {
		t.Errorf("close after a spectator's message = %d, want 1008", got.Code)
	}
}

func TestObserver_WhenTooManyWatch_ShouldRefuseTheNextUntilOneLeaves(t *testing.T) {
	h := newHarness(t, withSocket(func(c *server.SocketConfig) { c.MaxObservers = 1 }))
	h.create("alice")
	readUntil(t, h.joinAlice(), isGameStarted)
	ws := h.dial(testGameID + "/observe")
	readObserved(t, ws)

	path := "/ws/" + testGameID + "/observe"
	if got := h.get(path); got.status != http.StatusServiceUnavailable {
		t.Errorf("a spectator past the limit = %d, want 503", got.status)
	}

	_ = ws.Close(websocket.StatusNormalClosure, "")
	eventually(t, func() bool { return h.get(path).status != http.StatusServiceUnavailable })
}
