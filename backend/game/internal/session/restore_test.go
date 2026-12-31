package session_test

import (
	"bytes"
	"reflect"
	"slices"
	"testing"
	"testing/synctest"
	"time"

	"github.com/google/go-cmp/cmp"

	"github.com/MahjongRepository/ronin/backend/game/internal/bots"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
	"github.com/MahjongRepository/ronin/backend/game/internal/messaging"
	"github.com/MahjongRepository/ronin/backend/game/internal/session"
	"github.com/MahjongRepository/ronin/backend/game/internal/wire"
)

func (h *harness) checkRebuildsAlike(t *testing.T) session.GameState {
	t.Helper()
	second := h.crash()
	want, got := h.m.StateOf(testGameID), second.m.StateOf(testGameID)
	if !reflect.DeepEqual(got.Engine, want.Engine) {
		t.Error("the rebuilt engine game differs from the original")
	}
	if !bytes.Equal(got.Replay, want.Replay) {
		t.Error("the rebuilt replay differs from the original")
	}
	if !slices.Equal(got.Awaited, want.Awaited) {
		t.Errorf("the rebuilt game awaits %v, want %v", got.Awaited, want.Awaited)
	}

	return got
}

func TestRebuild_WhenACallerPassedAndLeftAndLaterAWinDisplacedACaller_ShouldGiveTheSameGame(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		wall := fixedWall(t, [tile.MaxSeats][]tile.TileID{
			junkHand(t, 2),
			copies(t, 1, "1357m2468p346s11z"),
			slices.Concat(copies(t, 3, "1357m2468p79s1z"), copies(t, 1, "55s")),
			copies(t, 0, "123456789m6661z"),
		}, copies(t, 3, "5s"))
		h := newHarness(t, withSeed(seedSeating(t, 0, 1, 2, 3)), withWalls(wall), withTiming(noWaits), withSaving)
		conns := h.start("Alice", "Bob", "Carol", "Dave")
		alice, bob, carol, dave := conns[0], conns[1], conns[2], conns[3]
		discardDrawn(t, h, alice)
		h.act(bob, answer(lastWaitID(t, bob), play.PassAction()))
		h.m.Disconnect(bob, session.DropClientClosed)
		synctest.Wait()

		rebuilt := h.checkRebuildsAlike(t)
		if len(rebuilt.Awaited) != 1 || rebuilt.Awaited[0].Index() != 2 {
			t.Fatalf("the rebuilt game awaits %v after bob passed, want carol alone", rebuilt.Awaited)
		}

		h.reconnect("ticket-Bob")
		pair := copies(t, 1, "55s")
		h.act(carol, messaging.GameActionMessage{
			Action: messaging.GameActionPon,
			WaitID: intOf(t, callPrompt(t, carol), wire.KeyWaitID),
			Play:   play.Some(play.PonAction([2]tile.TileID{pair[0], pair[1]})),
		})
		h.act(carol, discard(lastWaitID(t, carol), copies(t, 3, "1z")[0]))
		sleep(harnessBaseTurn + 2*time.Second)
		h.act(dave, answer(lastWaitID(t, dave), play.RonAction()))

		h.checkRebuildsAlike(t)
	})
}

func wallWithoutCalls(t *testing.T) [tile.TileIDCount]tile.TileID {
	t.Helper()
	return fixedWall(t, [tile.MaxSeats][]tile.TileID{
		junkHand(t, 0), junkHand(t, 1), junkHand(t, 2), junkHand(t, 3),
	}, copies(t, 0, "1234z1234z"))
}

func fourSeatsWithoutCalls(t *testing.T, names ...string) (*harness, []*fakeConn) {
	t.Helper()
	h := newHarness(t, withSeed(seedSeating(t, 0, 1, 2, 3)), withWalls(wallWithoutCalls(t)), withTiming(noWaits), withSaving)
	h.create("Alice", "Bob", "Carol", "Dave")
	conns := make([]*fakeConn, 0, len(names))
	for _, name := range names {
		conns = append(conns, h.join(name))
	}

	sleep(session.DefaultTiming().PendingGame)
	return h, conns
}

func returnWaitOf(t *testing.T, conn *fakeConn) wire.Value {
	t.Helper()
	snapshots := ofSession(conn.messages(), "game_reconnected")
	if len(snapshots) == 0 {
		t.Fatalf("%s got no snapshot", conn.id)
	}

	left, _ := snapshots[len(snapshots)-1].Get(wire.KeyReturnWait)
	return left
}

func TestRestore_WhenEveryAwaitedPlayerReturns_ShouldHoldTheTableUntilThenAndPlayItToItsEnd(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		before, conns := fourSeatsWithoutCalls(t, "Alice", "Bob", "Carol")
		before.reconnectAliceClaiming("laptop", 0)
		phone := before.reconnectAliceClaiming("phone", 1)
		discardDrawn(t, before, phone)
		discardDrawn(t, before, conns[1])
		discardDrawn(t, before, conns[2])
		lastSeen := lastDraw(t, phone)
		lastSeenWaitID := intOf(t, lastSeen, wire.KeyWaitID)

		h := before.crash()
		_, steps := h.countLiveRows(t)
		alice, bob := h.reconnectAliceClaiming("phone", 1), h.reconnect("ticket-Bob")
		h.m.Resync(alice)
		synctest.Wait()
		frozen := ofSession(alice.messages(), "game_reconnected")
		if len(frozen) != 2 {
			t.Fatalf("alice got %d snapshots in the wait, want one for her return and one for her resync", len(frozen))
		}

		h.act(alice, discard(intOf(t, frozen[1], wire.KeyWaitID), drawnTile(t, lastSeen)))
		sleep(time.Minute)
		if got := len(alice.messages()); got != len(frozen) {
			t.Errorf("alice got %d messages in the wait, want her %d snapshots and nothing else", got, len(frozen))
		}
		for _, snapshot := range frozen {
			if got, _ := snapshot.Get(wire.KeyReturnWait); got != wire.Int(600) {
				t.Errorf("return wait of alice's snapshot = %v, want the whole 600 s", got)
			}
		}
		if _, got := h.countLiveRows(t); got != steps {
			t.Errorf("%d steps after a minute of the wait, want the %d before it", got, steps)
		}

		dave, carol := h.reconnect("ticket-Dave"), h.reconnect("ticket-Carol")
		if got, _ := carol.messages()[0].Get(wire.KeyReturnWait); got != wire.Int(540) {
			t.Errorf("carol's first message = %v, want a snapshot with the 540 s left of the wait", carol.messages()[0])
		}
		for _, conn := range []*fakeConn{alice, bob, carol, dave} {
			if got := returnWaitOf(t, conn); got != nil {
				t.Errorf("return wait of %s once everyone is back = %v, want none", conn.id, got)
			}
		}

		opening := lastOpening(t, alice)
		snapshots := ofSession(alice.messages(), "game_reconnected")
		waitID := intOf(t, opening, wire.KeyWaitID)
		if got := intOf(t, snapshots[len(snapshots)-1], wire.KeyWaitID); got != waitID || waitID <= lastSeenWaitID {
			t.Errorf("wait ids of alice's snapshot and opening = %d, %d, want one id above %d", got, waitID, lastSeenWaitID)
		}

		_, released := h.countLiveRows(t)
		if released != steps+1 {
			t.Errorf("%d steps at the release, want %d, dave's return saved too", released, steps+1)
		}

		h.act(alice, defaultAnswer(t, opening))
		if got := len(ofEvent(bob.messages(), wire.EventDiscard)); got != 1 {
			t.Errorf("bob saw %d discards after alice's move, want 1", got)
		}
		if _, got := h.countLiveRows(t); got != released+1 {
			t.Errorf("%d steps after alice's move, want %d", got, released+1)
		}

		playOut(t, alice)
		if reason, _ := h.playedGame(t); reason.String != "completed" {
			t.Errorf("end_reason = %q, want completed", reason.String)
		}
		if games, left := h.countLiveRows(t); games != 0 || left != 0 {
			t.Errorf("%d games and %d steps are left of the ended game, want none", games, left)
		}
		if len(ofEvent(h.replay(t), wire.EventGameEnd)) != 1 {
			t.Error("the saved replay holds no game end")
		}
	})
}

func TestRestore_WhenPlayersStayAway_ShouldGoOnWithStandInsOrEndAbandonedAtTheReturnWait(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		before, _ := fourSeatsWithoutCalls(t, "Alice", "Bob")
		h, deserted := before.crash(), before.crash()
		_, steps := h.countLiveRows(t)
		h.m.Disconnect(h.reconnect("ticket-Alice"), session.DropNetworkError)
		synctest.Wait()
		reason, _ := h.playedGame(t)
		if _, got := h.countLiveRows(t); reason.Valid || got != steps {
			t.Errorf("once alice dropped again the game ended as %q with %d steps, want it open with %d", reason.String, got, steps)
		}

		alice := h.reconnect("ticket-Alice")
		sleep(session.DefaultReturnWait - time.Millisecond)
		if got := returnWaitOf(t, alice); got != wire.Int(600) {
			t.Errorf("alice's last return wait = %v, want 600 s until the deadline", got)
		}
		if reason, _ := deserted.playedGame(t); reason.Valid {
			t.Errorf("the deserted table ended as %q before the deadline", reason.String)
		}

		sleep(time.Millisecond)
		if got := returnWaitOf(t, alice); got != nil {
			t.Errorf("alice's return wait at the deadline = %v, want none", got)
		}
		if got := len(ofSession(alice.messages(), "seat_control")); got != 1 {
			t.Errorf("alice got %d seat_control, want bob's stand-in alone", got)
		}
		if reason, _ := deserted.playedGame(t); reason.String != "abandoned" {
			t.Errorf("the deserted table's end_reason = %q, want abandoned", reason.String)
		}
		if games, steps := deserted.countLiveRows(t); games != 0 || steps != 0 {
			t.Errorf("%d games and %d steps are left of the deserted table, want none", games, steps)
		}

		h.act(alice, defaultAnswer(t, lastOpening(t, alice)))
		sleep(time.Second)
		if got := len(ofEvent(alice.messages(), wire.EventDiscard)); got < 2 {
			t.Errorf("alice saw %d discards, want her own and those of the stand-ins", got)
		}

		bob := h.reconnect("ticket-Bob")
		if got := returnWaitOf(t, bob); got != nil {
			t.Errorf("bob's return wait after the deadline = %v, want none", got)
		}
		if got := len(ofSession(alice.messages(), "seat_control")); got != 2 {
			t.Errorf("alice got %d seat_control, want bob's return too", got)
		}
	})
}

func TestRestore_WhenTheServerDiedInARoundEndsPause_ShouldDealTheNextRoundOnceEveryoneIsBack(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		seed := seedSeating(t, 0, 1, 2)
		before := newHarness(t, withSeed(seed), withWalls(doubleRonWall(t), shuffledWall(seed, 1)), withTiming(noWaits), withSaving)
		doubleRon(t, before)

		h := before.crash()
		h.reconnect("ticket-Alice")
		h.reconnect("ticket-Carol")
		bob := h.reconnect("ticket-Bob")
		if deals, draws := len(ofEvent(bob.messages(), wire.EventRoundStarted)), len(ofEvent(bob.messages(), wire.EventDraw)); deals != 1 || draws != 1 {
			t.Errorf("bob, the next dealer, got %d deals and %d draws, want one of each", deals, draws)
		}
	})
}

func TestRestore_WhenServerBotsPlay_ShouldAskThemWithTheWholeHandAndOnlyWhereTheirLevelRuns(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		before, alice, provider, _ := aliceAgainstBots(t, firstLegal, bots.Easy, bots.Medium, bots.Easy)
		before.confirm(alice)
		discardDrawn(t, before, alice)
		sleep(4 * time.Second)

		h := before.crash()
		withoutBots, restored := before.restart(func(c *session.Config) { c.Bots = nil })
		withoutBots.allowErrs = true
		if len(restored) != 0 {
			t.Errorf("a server without the bots restored %v, want none", restored)
		}

		discardDrawn(t, before, alice)
		uninterrupted := provider.questions()
		back := h.reconnect("ticket-Alice")
		discardDrawn(t, h, back)
		if !reflect.DeepEqual(provider.questions(), uninterrupted) {
			t.Error("the restored game's bots are asked with another hand than those of the uninterrupted game")
		}

		picksOthers, _ := before.restart(func(c *session.Config) { c.Pick = func(n int) int { return n - 1 } })
		started := ofEvent(alice.messages(), wire.EventGameStarted)[0]
		seated, _ := started.Get(wire.KeyPlayers)
		reseated, _ := ofSession(picksOthers.reconnect("ticket-Alice").messages(), "game_reconnected")[0].Get(wire.KeyPlayers)
		for i, player := range reseated.(wire.Array) {
			was, _ := seated.(wire.Array)[i].(wire.Map).Get(wire.KeyCharacter)
			if got, _ := player.(wire.Map).Get(wire.KeyCharacter); got != was {
				t.Errorf("character in seat %d after the restart = %v, want the %v it started with", i, got, was)
			}
		}

		playOut(t, back)
		if reason, _ := h.playedGame(t); reason.String != "completed" {
			t.Errorf("end_reason = %q, want completed", reason.String)
		}
	})
}

func TestRestore_WhenTheGameIsRanked_ShouldKeepTheStakesAndSettleItWithNobodyBack(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		seed := seedSeating(t, 0, 1, 2, 3)
		before := newHarness(t, withSeed(seed), withWalls(shuffledWall(seed, 0)), withSaving)
		before.createHumanPlayers(t, "user-Alice", "user-Bob", "user-Carol", "user-Dave")
		_, err := before.openDB(t).ExecContext(t.Context(), "INSERT INTO player_ranks (user_id, seats, rank, points, lasts_in_a_row, "+
			"solo_games, solo_places, people_games, people_places) VALUES ('user-Alice', 4, '1d', 300, 0, 0, 0, 0, 0)")
		if err != nil {
			t.Fatal(err)
		}

		err = before.m.CreatePendingGame(testGameID, specs("Alice", "Bob", "Carol", "Dave"), nil, session.SeatingShuffled,
			play.RulesetRonin4P, session.GameSettings{Ranked: true})
		if err != nil {
			t.Fatalf("CreatePendingGame error = %v", err)
		}

		conns := make([]*fakeConn, 0, 4)
		for _, name := range []string{"Alice", "Bob", "Carol", "Dave"} {
			conns = append(conns, before.join(name))
		}

		for _, conn := range conns {
			before.confirm(conn)
		}

		h := before.crash()
		alice := h.reconnect("ticket-Alice")
		atStart, _ := ofEvent(conns[0].messages(), wire.EventGameStarted)[0].Get(wire.KeyGameOptions)
		restored, _ := reconnected(t, alice).Get(wire.KeyGameOptions)
		if diff := cmp.Diff(atStart, restored); diff != "" {
			t.Errorf("alice's options after the restart differ (-start +restored):\n%s", diff)
		}

		h.m.Disconnect(alice, session.DropClientClosed)
		sleep(4 * time.Hour)
		if reason, _ := h.playedGame(t); reason.String != "completed" {
			t.Errorf("end_reason = %q, want completed", reason.String)
		}

		var settled int
		err = h.openDB(t).QueryRowContext(t.Context(), "SELECT count(*) FROM player_ranks").Scan(&settled)
		if err != nil || settled != 4 {
			t.Errorf("%d ranks settled (error %v), want all 4", settled, err)
		}
	})
}
