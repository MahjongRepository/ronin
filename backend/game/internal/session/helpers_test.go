package session_test

import (
	"bytes"
	"compress/gzip"
	"context"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"sync"
	"testing"
	"testing/synctest"
	"time"

	"github.com/MahjongRepository/ronin/backend/game/internal/bots"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
	"github.com/MahjongRepository/ronin/backend/game/internal/messaging"
	"github.com/MahjongRepository/ronin/backend/game/internal/session"
	"github.com/MahjongRepository/ronin/backend/game/internal/store"
	"github.com/MahjongRepository/ronin/backend/game/internal/wire"
	"github.com/MahjongRepository/ronin/backend/internal/achievements"
	"github.com/MahjongRepository/ronin/backend/internal/playerstats"
	"github.com/MahjongRepository/ronin/backend/internal/replayfile"
)

var noClaim = play.Option[messaging.Claim]{}

const (
	testGameID        = "game-0001"
	lobbyAccountsPath = "../../../internal/testdata/lobby_accounts.sql"
)

type fakeConn struct {
	id      string
	gameID  string
	silence time.Duration
	release chan struct{}

	mu     sync.Mutex
	sent   []wire.Map
	closed bool
	code   session.CloseCode
	broken int
}

func (c *fakeConn) ID() string     { return c.id }
func (c *fakeConn) GameID() string { return c.gameID }

func (c *fakeConn) SilentSince(now time.Time) time.Time { return now.Add(-c.silence) }

func (c *fakeConn) Send(data []byte) {
	m, err := wire.Decode(data)
	if err != nil {
		panic("the session sent an undecodable message: " + err.Error())
	}

	if c.release != nil {
		<-c.release
	}

	c.mu.Lock()
	defer c.mu.Unlock()
	if c.broken > 0 {
		c.broken--
		panic("send on a broken connection")
	}

	if !c.closed {
		c.sent = append(c.sent, m)
	}
}

func (c *fakeConn) breakSends(n int) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.broken = n
}

func (c *fakeConn) Close(code session.CloseCode, _ string) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if !c.closed {
		c.closed, c.code = true, code
	}
}

func (c *fakeConn) messages() []wire.Map {
	c.mu.Lock()
	defer c.mu.Unlock()
	return slices.Clone(c.sent)
}

func (c *fakeConn) closeCode() (session.CloseCode, bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.code, c.closed
}

type lockedBuffer struct {
	mu  sync.Mutex
	buf bytes.Buffer
}

func (b *lockedBuffer) Write(p []byte) (int, error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.buf.Write(p)
}

func (b *lockedBuffer) String() string {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.buf.String()
}

type harness struct {
	t         *testing.T
	m         *session.Manager
	dbPath    string
	livePath  string
	replayDir string
	logs      *lockedBuffer
	options   []option
	allowErrs bool
	nextConn  int
}

type option func(*session.Config)

func withTiming(edit func(*session.Timing)) option {
	return func(c *session.Config) { edit(&c.Timing) }
}

func withSeed(seed engine.Seed) option {
	return func(c *session.Config) { c.Seeds = func() engine.Seed { return seed } }
}

func withWalls(walls ...[tile.TileIDCount]tile.TileID) option {
	return func(c *session.Config) {
		c.Setup = func(engine.Seed, play.Ruleset) engine.Setup { return engine.Setup{Walls: play.Fixed{Walls: walls}} }
	}
}

func withSanmaWall(wall [tile.SanmaTileIDCount]tile.TileID) option {
	return func(c *session.Config) {
		c.Setup = func(_ engine.Seed, ruleset play.Ruleset) engine.Setup {
			return engine.Setup{Ruleset: ruleset, Walls: play.SanmaFixed{Walls: [][tile.SanmaTileIDCount]tile.TileID{wall}}}
		}
	}
}

const (
	harnessBaseTurn  = 10 * time.Second
	timeoutAllowance = 500 * time.Millisecond
)

func newHarness(t *testing.T, options ...option) *harness {
	t.Helper()
	return newHarnessIn(t, t.TempDir(), options)
}

func newHarnessIn(t *testing.T, dir string, options []option) *harness {
	t.Helper()
	logs := &lockedBuffer{}
	logger := slog.New(slog.NewTextHandler(logs, &slog.HandlerOptions{Level: slog.LevelDebug}))
	db, err := store.Open(t.Context(), filepath.Join(dir, "game.db"), logger)
	if err != nil {
		t.Fatalf("store.Open error = %v", err)
	}

	timing := session.DefaultTiming()
	timing.BaseTurn = harnessBaseTurn
	cfg := session.Config{
		Timing:   timing,
		Capacity: 10,
		DB:       db,
		Replays:  replayfile.New(filepath.Join(dir, "replays")),
		Logger:   logger,
		Bots:     bots.Defaults{},
	}
	for _, apply := range options {
		apply(&cfg)
	}

	if cfg.Build != "" {
		cfg.LiveGames, err = store.OpenLiveGames(t.Context(), filepath.Join(dir, "live.db"), logger)
		if err != nil {
			t.Fatalf("store.OpenLiveGames error = %v", err)
		}
	}

	m, err := session.New(context.Background(), cfg)
	if err != nil {
		t.Fatalf("session.New error = %v", err)
	}

	h := &harness{
		t: t, m: m, dbPath: filepath.Join(dir, "game.db"), livePath: filepath.Join(dir, "live.db"), replayDir: filepath.Join(dir, "replays"), logs: logs, options: options,
	}
	t.Cleanup(func() {
		shutdownErr := m.Shutdown(context.Background())
		if shutdownErr != nil {
			t.Errorf("Shutdown error = %v", shutdownErr)
		}

		closeErr := db.Close()
		if cfg.LiveGames != nil {
			closeErr = errors.Join(closeErr, cfg.LiveGames.Close())
		}
		if closeErr != nil {
			t.Errorf("close the databases error = %v", closeErr)
		}
		if !h.allowErrs && strings.Contains(logs.String(), "level=ERROR") {
			t.Errorf("the session logged an error:\n%s", logs.String())
		}
	})

	return h
}

func (h *harness) crash() *harness {
	h.t.Helper()
	restarted, restored := h.restart()
	if !slices.Equal(restored, []string{testGameID}) {
		h.t.Fatalf("Restore = %v, want %s", restored, testGameID)
	}

	return restarted
}

func (h *harness) restart(changed ...option) (restarted *harness, restored []string) {
	h.t.Helper()
	dir := h.t.TempDir()
	for _, path := range []string{h.dbPath, h.livePath} {
		_, err := openSQLite(h.t, path).ExecContext(h.t.Context(), "VACUUM INTO ?", filepath.Join(dir, filepath.Base(path)))
		if err != nil {
			h.t.Fatalf("copy %s error = %v", path, err)
		}
	}

	restarted = newHarnessIn(h.t, dir, slices.Concat(h.options, changed))
	restored, err := restarted.m.Restore(h.t.Context())
	if err != nil {
		h.t.Fatalf("Restore error = %v", err)
	}

	synctest.Wait()
	return restarted, restored
}

func (h *harness) assertSeatLogged(t *testing.T, message string) {
	t.Helper()
	for line := range strings.Lines(h.logs.String()) {
		if !strings.Contains(line, `msg="`+message+`"`) {
			continue
		}

		if !strings.Contains(line, " game_id="+testGameID+" ") || !strings.Contains(line, " seat=") {
			t.Errorf("log line %q names no game_id and seat", line)
		}

		return
	}
	t.Errorf("no %q in the logs", message)
}

func (h *harness) assertConnectionLogged(t *testing.T, message string, conn *fakeConn) {
	t.Helper()
	h.assertSeatLogged(t, message)
	for line := range strings.Lines(h.logs.String()) {
		if strings.Contains(line, `msg="`+message+`"`) &&
			strings.Contains(line, "connection_id="+conn.ID()+" ") && strings.Contains(line, " player_name=Alice") {
			return
		}
	}
	t.Errorf("no %q naming connection %s and its player in the logs", message, conn.ID())
}

func (h *harness) takeoversLogged(field string) []string {
	var values []string
	for line := range strings.Lines(h.logs.String()) {
		_, after, taken := strings.Cut(line, `msg="connection taken over"`)
		_, value, named := strings.Cut(after, " "+field+"=")
		if taken && named {
			values = append(values, strings.Fields(value)[0])
		}
	}

	return values
}

func logLineWith(logs, field string) string {
	for line := range strings.Lines(logs) {
		if strings.Contains(line, " "+field+" ") {
			return line
		}
	}

	return ""
}

func specs(names ...string) []session.PlayerSpec {
	players := make([]session.PlayerSpec, 0, len(names))
	for _, name := range names {
		players = append(players, session.PlayerSpec{Name: name, UserID: "user-" + name, Ticket: "ticket-" + name})
	}

	return players
}

func easyBots(n int) []bots.Level {
	return slices.Repeat([]bots.Level{bots.Easy}, n)
}

func (h *harness) create(names ...string) {
	h.t.Helper()
	h.createUnder(play.RulesetRonin4P, names...)
}

func (h *harness) createUnder(ruleset play.Ruleset, names ...string) {
	h.t.Helper()
	err := h.m.CreatePendingGame(testGameID, specs(names...), easyBots(ruleset.Table().SeatCount()-len(names)),
		session.SeatingShuffled, ruleset, session.GameSettings{})
	if err != nil {
		h.t.Fatalf("CreatePendingGame error = %v", err)
	}
}

func (h *harness) connect() *fakeConn {
	h.nextConn++
	conn := &fakeConn{id: "conn-" + strconv.Itoa(h.nextConn), gameID: testGameID}
	h.m.Connect(conn)
	return conn
}

func (h *harness) connectHeld() *fakeConn {
	conn := h.connect()
	conn.release = make(chan struct{})
	return conn
}

func (h *harness) join(name string) *fakeConn {
	conn := h.connect()
	h.m.Join(conn, "ticket-"+name, noClaim)
	synctest.Wait()
	return conn
}

func (h *harness) start(names ...string) []*fakeConn {
	h.t.Helper()
	return h.startUnder(play.RulesetRonin4P, names...)
}

func (h *harness) startUnder(ruleset play.Ruleset, names ...string) []*fakeConn {
	h.t.Helper()
	h.createUnder(ruleset, names...)
	conns := make([]*fakeConn, 0, len(names))
	for _, name := range names {
		conns = append(conns, h.join(name))
	}

	return conns
}

func (h *harness) act(conn *fakeConn, message messaging.GameActionMessage) {
	h.m.Act(conn, message)
	synctest.Wait()
}

func (h *harness) confirm(conn *fakeConn) {
	h.act(conn, messaging.GameActionMessage{Action: messaging.GameActionConfirmRound, WaitID: lastWaitID(h.t, conn)})
}

func sleep(d time.Duration) {
	time.Sleep(d)
	synctest.Wait()
}

func (h *harness) openDB(t *testing.T) *sql.DB {
	t.Helper()
	return openSQLite(t, h.dbPath)
}

func openSQLite(t *testing.T, path string) *sql.DB {
	t.Helper()
	db, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatalf("sql.Open error = %v", err)
	}

	t.Cleanup(func() {
		closeErr := db.Close()
		if closeErr != nil {
			t.Errorf("close the test's database handle: %v", closeErr)
		}
	})

	return db
}

func (h *harness) createHumanPlayers(t *testing.T, userIDs ...string) {
	t.Helper()
	schema, err := os.ReadFile(lobbyAccountsPath)
	if err != nil {
		t.Fatalf("read %s: %v", lobbyAccountsPath, err)
	}

	db := h.openDB(t)
	_, err = db.ExecContext(t.Context(), string(schema))
	if err != nil {
		t.Fatalf("load %s: %v", lobbyAccountsPath, err)
	}

	for _, id := range userIDs {
		_, err = db.ExecContext(t.Context(),
			"INSERT INTO players (id, username, account_type) VALUES (?, ?, 'human')", id, id)
		if err != nil {
			t.Fatalf("insert player %s error = %v", id, err)
		}
	}
}

func (h *harness) playerStats(t *testing.T) map[string]playerstats.Stats {
	t.Helper()
	byUser := map[string]playerstats.Stats{}
	for userID, stored := range storedByUser[playerstats.Stored](t, h, "SELECT user_id, data FROM player_stats") {
		if _, isLevel := playerstats.LevelOfName(userID); !isLevel {
			byUser[userID] = playerstats.Stats(stored)
		}
	}

	return byUser
}

func (h *harness) playerAchievements(t *testing.T) map[string]achievements.Progress {
	t.Helper()
	byUser := map[string]achievements.Progress{}
	for userID, stored := range storedByUser[string](t, h, "SELECT user_id, json_quote(hex(progress)) FROM player_achievements") {
		progress, err := hex.DecodeString(stored)
		if err != nil {
			t.Fatalf("progress of %s: %v", userID, err)
		}

		record, err := achievements.DecodeRecord(progress, nil)
		if err != nil {
			t.Fatalf("progress of %s: %v", userID, err)
		}

		byUser[userID] = record.Progress
	}

	return byUser
}

func storedByUser[T any](t *testing.T, h *harness, query string) map[string]T {
	t.Helper()
	rows, err := h.openDB(t).QueryContext(t.Context(), query)
	if err != nil {
		t.Fatalf("%s error = %v", query, err)
	}
	defer func() {
		closeErr := rows.Close()
		if closeErr != nil {
			t.Errorf("close rows: %v", closeErr)
		}
	}()

	byUser := map[string]T{}
	for rows.Next() {
		var userID, data string
		err = rows.Scan(&userID, &data)
		if err != nil {
			t.Fatalf("%s: scan error = %v", query, err)
		}

		var counters T
		err = json.Unmarshal([]byte(data), &counters)
		if err != nil {
			t.Fatalf("%s: decode the row of %s error = %v", query, userID, err)
		}
		byUser[userID] = counters
	}

	if rows.Err() != nil {
		t.Fatalf("%s: read error = %v", query, rows.Err())
	}

	return byUser
}

func (h *harness) playedGame(t *testing.T) (endReason sql.NullString, data string) {
	t.Helper()
	row := h.openDB(t).QueryRowContext(t.Context(), "SELECT end_reason, data FROM played_games WHERE id = ?", testGameID)
	err := row.Scan(&endReason, &data)
	if err != nil {
		t.Fatalf("read played_games row error = %v", err)
	}

	return endReason, data
}

func (h *harness) rankedAccounts(t *testing.T) (count int) {
	t.Helper()
	err := h.openDB(t).QueryRowContext(t.Context(), "SELECT count(*) FROM player_ranks").Scan(&count)
	if err != nil {
		t.Fatalf("count player_ranks error = %v", err)
	}

	return count
}

func (h *harness) hasPlayedGame(t *testing.T) bool {
	t.Helper()
	var count int
	err := h.openDB(t).QueryRowContext(t.Context(), "SELECT COUNT(*) FROM played_games").Scan(&count)
	if err != nil {
		t.Fatalf("count played_games error = %v", err)
	}

	return count > 0
}

func (h *harness) playedGameRow(t *testing.T) [4]sql.NullString {
	t.Helper()
	var row [4]sql.NullString
	err := h.openDB(t).QueryRowContext(t.Context(),
		"SELECT started_at, ended_at, end_reason, data FROM played_games WHERE id = ?", testGameID,
	).Scan(&row[0], &row[1], &row[2], &row[3])
	if err != nil {
		t.Fatalf("read played_games row error = %v", err)
	}

	return row
}

func (h *harness) replayBytes(t *testing.T) []byte {
	t.Helper()
	content, err := replayfile.New(h.replayDir).Read(testGameID)
	if err != nil {
		t.Fatalf("Replays.Read error = %v", err)
	}

	return content
}

func (h *harness) replay(t *testing.T) []wire.Map {
	t.Helper()
	return decodeReplay(t, h.replayBytes(t))
}

func intOf(t *testing.T, m wire.Map, k wire.Key) int {
	t.Helper()
	v, ok := m.Get(k)
	n, isInt := v.(wire.Int)
	if !ok || !isInt {
		t.Fatalf("%v has no integer %v", m, k)
	}

	return int(n)
}

func eventType(m wire.Map) (wire.EventType, bool) {
	v, ok := m.Get(wire.KeyEventType)
	n, isInt := v.(wire.Int)
	return wire.EventType(n), ok && isInt
}

func sessionType(m wire.Map) string {
	v, _ := m.Get(wire.KeySessionType)
	s, _ := v.(wire.Str)
	return string(s)
}

func ofEvent(messages []wire.Map, event wire.EventType) []wire.Map {
	var found []wire.Map
	for _, m := range messages {
		if got, ok := eventType(m); ok && got == event && sessionType(m) == "" {
			found = append(found, m)
		}
	}

	return found
}

func ofSession(messages []wire.Map, typ string) []wire.Map {
	var found []wire.Map
	for _, m := range messages {
		if sessionType(m) == typ {
			found = append(found, m)
		}
	}

	return found
}

func lastWaitID(t *testing.T, conn *fakeConn) int {
	t.Helper()
	for _, m := range slices.Backward(conn.messages()) {
		typ, _ := eventType(m)
		v, ok := m.Get(wire.KeyWaitID)
		if ok && typ != wire.EventError && sessionType(m) == "" {
			n, _ := v.(wire.Int)
			return int(n)
		}
	}
	t.Fatalf("no message to %s carries a wait id", conn.id)
	return 0
}

func decodeReplay(t *testing.T, compressed []byte) []wire.Map {
	t.Helper()
	reader, err := gzip.NewReader(bytes.NewReader(compressed))
	if err != nil {
		t.Fatalf("gzip.NewReader error = %v", err)
	}

	content, err := io.ReadAll(reader)
	if err != nil {
		t.Fatalf("read replay error = %v", err)
	}

	records, err := wire.DecodeReplay(content)
	if err != nil {
		t.Fatalf("DecodeReplay error = %v", err)
	}

	return records
}

func drawnTile(t *testing.T, opening wire.Map) tile.TileID {
	t.Helper()
	_, drawn, err := wire.UnpackDraw(intOf(t, opening, wire.KeyPackedMove))
	if err != nil {
		t.Fatalf("UnpackDraw error = %v", err)
	}

	return drawn
}

func discard(waitID int, t tile.TileID) messaging.GameActionMessage {
	return messaging.GameActionMessage{
		Action: messaging.GameActionDiscard, WaitID: waitID, Play: play.Some(play.DiscardAction(t)),
	}
}

func seedSeating(t *testing.T, seats ...int) engine.Seed {
	t.Helper()
	return seedSeatingUnder(t, play.RulesetRonin4P, seats...)
}

func seedSeatingUnder(t *testing.T, ruleset play.Ruleset, seats ...int) engine.Seed {
	t.Helper()
	var seed engine.Seed
	for n := range 1 << 16 {
		seed[0], seed[1] = byte(n), byte(n>>8)
		permutation := engine.SeatPermutation(seed, ruleset)
		matches := true
		for i, want := range seats {
			matches = matches && permutation[i].Index() == want
		}

		if matches {
			return seed
		}
	}
	t.Fatalf("no seed seats players at %v", seats)
	return seed
}

func noWaits(timing *session.Timing) {
	timing.GameStartConfirm = 0
	timing.AITurnDelay = 0
}

func soloDealer(t *testing.T, options ...option) (*harness, *fakeConn) {
	t.Helper()
	seed := seedSeating(t, 0)
	h := newHarness(t, append([]option{withSeed(seed), withWalls(shuffledWall(seed, 0), shuffledWall(seed, 1))},
		options...)...)
	return h, h.start("Alice")[0]
}

func (h *harness) reconnectedTimer(t *testing.T, conn *fakeConn) (bankAndMost [2]wire.Value) {
	t.Helper()
	h.m.Resync(conn)
	synctest.Wait()
	snapshots := ofSession(conn.messages(), "game_reconnected")
	if len(snapshots) == 0 {
		t.Fatalf("%s got no snapshot", conn.id)
	}

	settings, _ := snapshots[len(snapshots)-1].Get(wire.KeyTimerSettings)
	timer, _ := settings.(wire.Map)
	bankAndMost[0], _ = timer.Get(wire.KeyBankSeconds)
	bankAndMost[1], _ = timer.Get(wire.KeyMaxBankSeconds)
	return bankAndMost
}

func lastDraw(t *testing.T, conn *fakeConn) wire.Map {
	t.Helper()
	draws := ofEvent(conn.messages(), wire.EventDraw)
	if len(draws) == 0 {
		t.Fatalf("%s got no draw", conn.id)
	}

	return draws[len(draws)-1]
}

func lastOpening(t *testing.T, conn *fakeConn) wire.Map {
	t.Helper()
	for _, m := range slices.Backward(conn.messages()) {
		if _, ok := m.Get(wire.KeyBankSeconds); ok && sessionType(m) == "" {
			return m
		}
	}
	t.Fatalf("%s got no opening", conn.id)
	return nil
}

func threeHumans(t *testing.T, wall [tile.TileIDCount]tile.TileID) (*harness, [3]*fakeConn) {
	t.Helper()
	h := newHarness(t, withSeed(seedSeating(t, 0, 1, 2)), withWalls(wall), withTiming(noWaits))
	conns := h.start("Alice", "Bob", "Carol")
	return h, [3]*fakeConn{conns[0], conns[1], conns[2]}
}

func roundEndResult(t *testing.T, conn *fakeConn) wire.Value {
	t.Helper()
	ends := ofEvent(conn.messages(), wire.EventRoundEnd)
	if len(ends) > 1 {
		t.Fatalf("%s got %d round ends, want at most 1", conn.id, len(ends))
	}

	if len(ends) == 0 {
		return nil
	}

	result, _ := ends[0].Get(wire.KeyResultType)
	return result
}

func callPrompt(t *testing.T, conn *fakeConn) wire.Map {
	t.Helper()
	prompts := ofEvent(conn.messages(), wire.EventCallPrompt)
	if len(prompts) != 1 {
		t.Fatalf("%s got %d call prompts, want 1", conn.id, len(prompts))
	}

	return prompts[0]
}

func answer(waitID int, action play.Action) messaging.GameActionMessage {
	kinds := map[play.ActionKind]messaging.GameAction{
		play.ActionPass: messaging.GameActionPass, play.ActionRon: messaging.GameActionRon,
	}
	return messaging.GameActionMessage{Action: kinds[action.Kind()], WaitID: waitID, Play: play.Some(action)}
}
