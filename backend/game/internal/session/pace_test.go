package session_test

import (
	"encoding/json"
	"slices"
	"testing"
	"testing/synctest"
	"time"

	"github.com/MahjongRepository/ronin/backend/game/internal/bots"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
	"github.com/MahjongRepository/ronin/backend/game/internal/messaging"
	"github.com/MahjongRepository/ronin/backend/game/internal/session"
	"github.com/MahjongRepository/ronin/backend/game/internal/store"
	"github.com/MahjongRepository/ronin/backend/game/internal/wire"
)

func defaultAnswer(t *testing.T, opening wire.Map) messaging.GameActionMessage {
	t.Helper()
	waitID := intOf(t, opening, wire.KeyWaitID)
	if typ, _ := eventType(opening); typ == wire.EventCallPrompt {
		return answer(waitID, play.PassAction())
	}

	return discard(waitID, drawnTile(t, opening))
}

func TestTurnTimeout_WhenBaseAndBankRunOut_ShouldDiscardTheDrawnTileAndEmptyTheBank(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		h, alice := soloDealer(t, withTiming(noWaits))
		drawn := drawnTile(t, lastDraw(t, alice))

		sleep(30*time.Second + timeoutAllowance - time.Millisecond)
		if got := len(ofEvent(alice.messages(), wire.EventDiscard)); got != 0 {
			t.Fatalf("the seat timed out before its base and bank ran out")
		}

		sleep(time.Millisecond)

		discards := ofEvent(alice.messages(), wire.EventDiscard)
		if len(discards) == 0 {
			t.Fatal("the timeout discarded nothing")
		}

		move, err := wire.UnpackDiscard(intOf(t, discards[0], wire.KeyPackedMove))
		if err != nil || move.Tile != drawn || !move.Tsumogiri {
			t.Errorf("timeout discard = %+v (%v), want tsumogiri of %d", move, err, drawn.Index())
		}
		if got, _ := lastOpening(t, alice).Get(wire.KeyBankSeconds); got != wire.Int(0) {
			t.Errorf("next opening bank = %v, want whole 0", got)
		}
		if got := h.m.Stats().TurnTimeouts; got != 1 {
			t.Errorf("TurnTimeouts = %d, want 1", got)
		}
		h.assertSeatLogged(t, "turn timeout, auto-discarding")
	})
}

func TestTurnTimeout_WhenAnAnswerLandsWithinTheNetworkAllowance_ShouldPlayItAndEmptyTheBank(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		h, alice := soloDealer(t, withTiming(noWaits))
		turn := lastDraw(t, alice)

		sleep(30*time.Second + timeoutAllowance - time.Millisecond)
		h.act(alice, defaultAnswer(t, turn))

		if got := h.m.Stats().TurnTimeouts; got != 0 {
			t.Errorf("TurnTimeouts after an answer received within the network allowance = %d, want 0", got)
		}
		if got := len(ofEvent(alice.messages(), wire.EventError)); got != 0 {
			t.Errorf("errors for the answer = %d, want none", got)
		}
		if got, _ := lastOpening(t, alice).Get(wire.KeyBankSeconds); got != wire.Int(0) {
			t.Errorf("next opening bank = %v, want whole 0", got)
		}
	})
}

func TestTimeout_WhenAWinIsOffered_ShouldDeclareIt(t *testing.T) {
	for _, tc := range []struct {
		name string
		wall func(*testing.T) [tile.TileIDCount]tile.TileID
		want wire.Value
	}{
		{name: "tsumo on a turn", wall: secondSeatTsumoWall, want: wire.Int(wire.ResultTsumo)},
		{name: "ron on a call", wall: ronAndPonWall, want: wire.Int(wire.ResultRon)},
	} {
		t.Run(tc.name, func(t *testing.T) {
			synctest.Test(t, func(t *testing.T) {
				h, seats := threeHumans(t, tc.wall(t))
				alice := seats[0]
				draw := lastDraw(t, alice)
				h.act(alice, discard(intOf(t, draw, wire.KeyWaitID), drawnTile(t, draw)))

				sleep(30*time.Second + timeoutAllowance)
				if got := roundEndResult(t, alice); got != tc.want {
					t.Errorf("round end result once the winner timed out = %v, want %v", got, tc.want)
				}
			})
		})
	}
}

func TestBank_WhenTheSeatActsPastItsBaseTime_ShouldKeepWhatIsLeftWholeOrFractional(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		h, alice := soloDealer(t, withTiming(noWaits))

		for _, tc := range []struct {
			name  string
			after time.Duration
			want  wire.Value
		}{
			{name: "whole seconds", after: 15 * time.Second, want: wire.Int(15)},
			{name: "fractional seconds", after: 12500 * time.Millisecond, want: wire.Float(12.5)},
		} {
			opening := lastOpening(t, alice)
			sleep(tc.after)
			h.act(alice, defaultAnswer(t, opening))
			if got, _ := lastOpening(t, alice).Get(wire.KeyBankSeconds); got != tc.want {
				t.Errorf("bank after acting at %v (%s) = %v, want %v", tc.after, tc.name, got, tc.want)
			}
		}
	})
}

func TestBank_WhenATurnIsAnsweredWithinASecondAndItsNetworkAllowance_ShouldGainASecondUpToFull(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		h, alice := soloDealer(t, withTiming(noWaits))

		for _, tc := range []struct {
			name  string
			after time.Duration
			want  wire.Value
		}{
			{name: "a quick turn on a full bank", after: 0, want: wire.Int(20)},
			{name: "a slow turn", after: 11500 * time.Millisecond, want: wire.Float(18.5)},
			{name: "a turn just too slow", after: 1300 * time.Millisecond, want: wire.Float(18.5)},
			{name: "a quick turn", after: 1299 * time.Millisecond, want: wire.Float(19.5)},
			{name: "a quick turn just below full", after: 0, want: wire.Int(20)},
		} {
			turn := lastDraw(t, alice)
			sleep(tc.after)
			h.act(alice, defaultAnswer(t, turn))
			for typ, _ := eventType(lastOpening(t, alice)); typ == wire.EventCallPrompt; typ, _ = eventType(lastOpening(t, alice)) {
				h.act(alice, defaultAnswer(t, lastOpening(t, alice)))
			}

			if got, _ := lastDraw(t, alice).Get(wire.KeyBankSeconds); got != tc.want {
				t.Errorf("bank after %s = %v, want %v", tc.name, got, tc.want)
			}
		}
	})
}

func (h *harness) requireSavedTimer(t *testing.T, want store.Timer) {
	t.Helper()
	_, data := h.playedGame(t)
	var row struct {
		Timer store.Timer `json:"timer"`
	}
	err := json.Unmarshal([]byte(data), &row)
	if err != nil || row.Timer != want {
		t.Errorf("timer of the game's row = %+v, %v, want %+v", row.Timer, err, want)
	}
}

func startTurbo(t *testing.T, h *harness, names ...string) []*fakeConn {
	t.Helper()
	err := h.m.CreatePendingGame(testGameID, specs(names...), easyBots(4-len(names)), session.SeatingShuffled, play.RulesetRonin4P,
		session.GameSettings{Turbo: true})
	if err != nil {
		t.Fatalf("CreatePendingGame error = %v", err)
	}

	conns := make([]*fakeConn, 0, len(names))
	for _, name := range names {
		conns = append(conns, h.join(name))
	}

	return conns
}

func TestTurbo_WhenTurnsAndCallsAreQuick_ShouldFillItsEmptyBankByTurnsAloneAndTimeOutOnTwoSecondsAndTheBank(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		h := newHarness(t, withSeed(seedSeating(t, 0, 1, 2)), withWalls(ronAndPonWall(t)), withTiming(noWaits))
		conns := startTurbo(t, h, "Alice", "Bob", "Carol")
		alice, bob, carol := conns[0], conns[1], conns[2]
		sleep(2 * time.Second)
		h.act(alice, defaultAnswer(t, lastDraw(t, alice)))
		h.act(bob, defaultAnswer(t, callPrompt(t, bob)))
		h.act(carol, defaultAnswer(t, callPrompt(t, carol)))

		bobsTurn := lastDraw(t, bob)
		if got, _ := bobsTurn.Get(wire.KeyBankSeconds); got != wire.Int(0) {
			t.Errorf("bob's bank after a quick pass = %v, want the 0 the hand started with", got)
		}

		h.act(bob, defaultAnswer(t, bobsTurn))
		if settings := h.reconnectedTimer(t, bob); settings != [2]wire.Value{wire.Float(1), wire.Float(5)} {
			t.Errorf("bob's bank and its most after a quick turn = %v, want 1 of 5", settings)
		}

		h.requireSavedTimer(t, store.Timer{Turbo: true, TurnSeconds: 2, MaxBankSeconds: 5})
	})

	synctest.Test(t, func(t *testing.T) {
		seed := seedSeating(t, 0)
		h := newHarness(t, withSeed(seed), withWalls(shuffledWall(seed, 0)), withTiming(noWaits))
		startTurbo(t, h, "Alice")

		sleep(4*time.Second + timeoutAllowance - time.Millisecond)
		if got := h.m.Stats().TurnTimeouts; got != 0 {
			t.Fatal("the first turn timed out before the deal's pause, its 2 s and the network allowance")
		}

		sleep(time.Millisecond)
		if got := h.m.Stats().TurnTimeouts; got != 1 {
			t.Errorf("TurnTimeouts = %d after the deal's pause, 2 s and the network allowance, want 1", got)
		}
	})
}

func TestTurbo_WhenTheStartIsConfirmed_ShouldCloseTheStartScreenTwoSecondsBeforeTheFirstDraw(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		h := newHarness(t, withSeed(seedSeating(t, 0, 1)))
		conns := startTurbo(t, h, "Alice", "Bob")
		alice, bob := conns[0], conns[1]

		h.confirm(alice)
		if got := len(ofSession(alice.messages(), "start_confirmed")); got != 0 {
			t.Fatal("the start screen closed before every seat confirmed")
		}

		h.confirm(bob)
		sleep(2*time.Second - time.Millisecond)
		for _, conn := range conns {
			if got := len(ofSession(conn.messages(), "start_confirmed")); got != 1 {
				t.Errorf("start_confirmed %s got = %d, want 1", conn.id, got)
			}
		}

		if got := len(ofEvent(alice.messages(), wire.EventDraw)); got != 0 {
			t.Fatal("the dealer drew before the deal's pause ended")
		}

		sleep(time.Millisecond)
		if got := len(ofEvent(alice.messages(), wire.EventDraw)); got != 1 {
			t.Errorf("the dealer's draws after the deal's pause = %d, want 1", got)
		}
	})
}

func TestTurbo_WhenTheNextHandIsDealt_ShouldShowItTwoSecondsBeforeTheFirstDrawAndEmptyTheBank(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		seed := seedSeating(t, 0, 1, 2)
		h := newHarness(t, withSeed(seed), withWalls(doubleRonWall(t), shuffledWall(seed, 1)), withTiming(noWaits))
		conns := startTurbo(t, h, "Alice", "Bob", "Carol")
		alice, bob, carol := conns[0], conns[1], conns[2]
		sleep(2 * time.Second)
		h.act(alice, defaultAnswer(t, lastDraw(t, alice)))
		for _, caller := range []*fakeConn{bob, carol} {
			h.act(caller, answer(intOf(t, callPrompt(t, caller), wire.KeyWaitID), play.RonAction()))
		}

		sleep(10 * time.Second)
		if got := len(ofEvent(alice.messages(), wire.EventRoundStarted)); got != 2 {
			t.Fatalf("hands alice saw dealt once the result closed = %d, want 2", got)
		}

		drawsOf := func() int {
			draws := 0
			for _, conn := range conns {
				draws += len(ofEvent(conn.messages(), wire.EventDraw))
			}

			return draws
		}
		before := drawsOf()
		if settings := h.reconnectedTimer(t, alice); settings != [2]wire.Value{wire.Float(0), wire.Float(5)} {
			t.Errorf("alice's bank and its most on the new deal = %v, want 0 of 5", settings)
		}

		sleep(2*time.Second - time.Millisecond)
		if got := drawsOf(); got != before {
			t.Fatal("the first draw came before the deal's pause ended")
		}

		sleep(time.Millisecond)
		if got := drawsOf(); got != before+1 {
			t.Errorf("first draws after the deal's pause = %d, want 1", got-before)
		}
	})
}

func TestBank_WhenTheNextHandIsDealt_ShouldResetToFull(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		_, alice := soloDealer(t, withTiming(noWaits))

		sleep(time.Hour)

		messages := alice.messages()
		deals := 0
		for _, m := range messages {
			typ, _ := eventType(m)
			if typ == wire.EventRoundStarted {
				deals++
			}

			if typ == wire.EventDraw && deals == 2 {
				if got, _ := m.Get(wire.KeyBankSeconds); got != wire.Int(20) {
					t.Errorf("first draw of the second hand bank = %v, want whole 20", got)
				}

				return
			}
		}
		t.Fatalf("no draw in a second hand (%d deals)", deals)
	})
}

func TestAITurns_WhenTheyFollowAHuman_ShouldKeepTsumogiriFlatAndGiveOnlyThinkingBotsAHumanPace(t *testing.T) {
	const flat, human = time.Second, 3 * time.Second
	for _, tc := range []struct {
		name     string
		players  []string
		levels   []bots.Level
		settings session.GameSettings
		want     []time.Duration
	}{
		{
			name: "a player who left, then easy and medium bots", players: []string{"Alice", "Bob"},
			levels: []bots.Level{bots.Easy, bots.Medium}, want: []time.Duration{flat, human, human},
		},
		{
			name: "a test game", players: []string{"Alice"}, settings: session.GameSettings{TestPlay: true},
			want: []time.Duration{flat, flat, flat},
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			synctest.Test(t, func(t *testing.T) {
				seed := seedSeating(t, 0, 1)
				h := newHarness(t, withSeed(seed), withWalls(shuffledWall(seed, 0)), withMoveDelay(human),
					withTiming(func(timing *session.Timing) { timing.GameStartConfirm = 0 }),
					func(c *session.Config) {
						c.Bots = &fakeBots{asked: map[tile.Seat]bots.Level{}, answer: func(d play.Decision) (int, error) {
							return slices.Index(d.Legal, d.Default), nil
						}}
					})
				err := h.m.CreatePendingGame(testGameID, specs(tc.players...), tc.levels, session.SeatingShuffled,
					play.RulesetRonin4P, tc.settings)
				if err != nil {
					t.Fatalf("CreatePendingGame error = %v", err)
				}

				alice := h.join("Alice")
				for _, name := range tc.players[1:] {
					h.m.Disconnect(h.join(name), session.DropClientClosed)
					synctest.Wait()
				}

				h.act(alice, defaultAnswer(t, lastDraw(t, alice)))
				for i, pace := range tc.want {
					sleep(pace - time.Millisecond)
					if got := len(ofEvent(alice.messages(), wire.EventDiscard)); got != i+1 {
						t.Fatalf("discards just before AI turn %d is due = %d, want %d", i+1, got, i+1)
					}

					sleep(time.Millisecond)
					if got := len(ofEvent(alice.messages(), wire.EventDiscard)); got != i+2 {
						t.Fatalf("discards once AI turn %d is due = %d, want %d", i+1, got, i+2)
					}
				}
			})
		})
	}
}

func TestRoundAdvancePause_WhenADoubleRonEndsTheRound_ShouldWaitOncePerWinner(t *testing.T) {
	for _, tc := range []struct {
		name      string
		settings  session.GameSettings
		want      time.Duration
		wantTimer store.Timer
	}{
		{name: "standard table", want: 30 * time.Second, wantTimer: store.Timer{TurnSeconds: 10, MaxBankSeconds: 20}},
		{
			name:      "table with a turn longer than the round advance",
			settings:  session.GameSettings{BaseTurn: play.Some(time.Minute), Bank: play.Some(time.Duration(0))},
			want:      2 * time.Minute,
			wantTimer: store.Timer{TurnSeconds: 60},
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			synctest.Test(t, func(t *testing.T) {
				h := newHarness(t, withSeed(seedSeating(t, 0, 1, 2)), withWalls(doubleRonWall(t)), withTiming(noWaits))
				err := h.m.CreatePendingGame(testGameID, specs("Alice", "Bob", "Carol"), easyBots(1), session.SeatingShuffled,
					play.RulesetRonin4P, tc.settings)
				if err != nil {
					t.Fatalf("CreatePendingGame error = %v", err)
				}

				alice, bob, carol := h.join("Alice"), h.join("Bob"), h.join("Carol")
				h.requireSavedTimer(t, tc.wantTimer)
				draw := lastDraw(t, alice)
				h.act(alice, discard(intOf(t, draw, wire.KeyWaitID), drawnTile(t, draw)))
				h.act(bob, answer(intOf(t, callPrompt(t, bob), wire.KeyWaitID), play.RonAction()))
				h.act(carol, answer(intOf(t, callPrompt(t, carol), wire.KeyWaitID), play.RonAction()))

				ends := ofEvent(alice.messages(), wire.EventRoundEnd)
				if len(ends) != 1 {
					t.Fatalf("alice got %d round ends, want 1", len(ends))
				}
				if got, _ := ends[0].Get(wire.KeyRoundAdvanceSeconds); got != wire.Int(int64(tc.want.Seconds())) {
					t.Errorf("round end pause timeout = %v, want %v", got, tc.want)
				}

				sleep(tc.want - time.Millisecond)
				if got := h.m.Stats().RoundAdvanceTimeouts; got != 0 {
					t.Fatalf("the pause timed out before %v", tc.want)
				}

				sleep(time.Millisecond)
				if got := h.m.Stats().RoundAdvanceTimeouts; got != 3 {
					t.Errorf("RoundAdvanceTimeouts = %d, want each of the three seats", got)
				}
			})
		})
	}
}

type leakyClock struct{}

func (leakyClock) Now() time.Time {
	return time.Now()
}

func (leakyClock) AfterFunc(d time.Duration, f func()) func() bool {
	time.AfterFunc(d, f)
	return func() bool { return false }
}

func TestTurnTimer_WhenItFiresAfterTheSeatActedAndItWasCancelled_ShouldBeDropped(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		h, alice := soloDealer(t, withTiming(noWaits), func(c *session.Config) { c.Clock = leakyClock{} })
		sleep(time.Second)
		h.act(alice, defaultAnswer(t, lastOpening(t, alice)))
		waitID := intOf(t, lastOpening(t, alice), wire.KeyWaitID)

		sleep(29*time.Second + 500*time.Millisecond)

		stats := h.m.Stats()
		if stats.TurnTimeouts+stats.MeldTimeouts != 0 {
			t.Errorf("timeouts = %+v, want the superseded timer dropped", stats)
		}
		if got := intOf(t, lastOpening(t, alice), wire.KeyWaitID); got != waitID {
			t.Errorf("alice's wait id = %d, want her open decision %d kept", got, waitID)
		}
	})
}
