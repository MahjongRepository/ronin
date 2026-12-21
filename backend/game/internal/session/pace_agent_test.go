package session_test

import (
	"context"
	"errors"
	"slices"
	"strings"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
	"github.com/MahjongRepository/ronin/backend/game/internal/messaging"
	"github.com/MahjongRepository/ronin/backend/game/internal/session"
	"github.com/MahjongRepository/ronin/backend/game/internal/wire"
)

type stubAgent func(ctx context.Context, decision play.Decision) (play.Action, error)

func (f stubAgent) Decide(ctx context.Context, view play.SeatView) (play.Action, error) {
	return f(ctx, view.Decision.Value)
}

func withAgent(agent session.Agent) option {
	return func(c *session.Config) { c.Agent = agent }
}

func onTurns(answer stubAgent) stubAgent {
	return func(ctx context.Context, decision play.Decision) (play.Action, error) {
		if _, call := decision.Context.(play.Call); call {
			return decision.Default, nil
		}

		return answer(ctx, decision)
	}
}

func offered(decision play.Decision, kind play.ActionKind, unlike play.Action) play.Action {
	for _, action := range decision.Legal {
		if action.Kind() == kind && action != unlike {
			return action
		}
	}

	return decision.Default
}

func handDiscard(decision play.Decision) play.Action {
	return offered(decision, play.ActionDiscard, decision.Default)
}

func TestAgent_WhenItAnswersAnAITurn_ShouldPlayAnOfferedAnswerElseTheDefaultOrFailOnAPanic(t *testing.T) {
	for _, tc := range []struct {
		name          string
		agent         stubAgent
		after         time.Duration
		wantDiscards  int
		wantTsumogiri bool
		wantFallback  bool
		wantFailed    bool
	}{
		{
			name:         "an offered discard",
			agent:        func(_ context.Context, d play.Decision) (play.Action, error) { return handDiscard(d), nil },
			wantDiscards: 4,
		},
		{
			name: "an error",
			agent: func(context.Context, play.Decision) (play.Action, error) {
				return play.Action{}, errors.New("agent unreachable")
			},
			wantDiscards: 4, wantTsumogiri: true, wantFallback: true,
		},
		{
			name: "a late answer",
			agent: func(ctx context.Context, d play.Decision) (play.Action, error) {
				<-ctx.Done()
				return handDiscard(d), nil
			},
			after:        session.DefaultTiming().BaseTurn,
			wantDiscards: 2, wantTsumogiri: true, wantFallback: true,
		},
		{
			name:       "a panic",
			agent:      func(context.Context, play.Decision) (play.Action, error) { panic("agent bug") },
			wantFailed: true,
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			synctest.Test(t, func(t *testing.T) {
				h, alice := soloDealer(t, withTiming(noWaits), withAgent(onTurns(tc.agent)))
				h.allowErrs = tc.wantFailed
				draw := lastDraw(t, alice)

				h.act(alice, discard(intOf(t, draw, wire.KeyWaitID), drawnTile(t, draw)))
				sleep(tc.after)

				if tc.wantFailed {
					if code, closed := alice.closeCode(); !closed || code != session.CloseInternalError {
						t.Errorf("alice close = %v, %v, want 1011", code, closed)
					}

					return
				}

				discards := ofEvent(alice.messages(), wire.EventDiscard)
				if len(discards) != tc.wantDiscards {
					t.Fatalf("discards alice saw = %d, want %d", len(discards), tc.wantDiscards)
				}

				move, err := wire.UnpackDiscard(intOf(t, discards[1], wire.KeyPackedMove))
				if err != nil || move.Tsumogiri != tc.wantTsumogiri {
					t.Errorf("first AI discard = %+v (%v), want tsumogiri %v", move, err, tc.wantTsumogiri)
				}

				fellBack := strings.Contains(h.logs.String(), "AI agent answer unusable, playing the default")
				if fellBack != tc.wantFallback {
					t.Errorf("fallback warning logged = %v, want %v", fellBack, tc.wantFallback)
				}
			})
		})
	}
}

func TestAgent_WhenACallersSeatIsTakenBackDuringItsRequest_ShouldLetTheOtherCallerAnswerAndDropTheLateOne(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		releaseCarolsCall := make(chan struct{})
		var bobAsked, carolAsked atomic.Bool
		agent := stubAgent(func(ctx context.Context, d play.Decision) (play.Action, error) {
			if _, call := d.Context.(play.Call); !call {
				return d.Default, nil
			}

			if d.Seat.Index() == 1 {
				bobAsked.Store(true)
				<-ctx.Done()
				return offered(d, play.ActionRon, d.Default), nil
			}

			carolAsked.Store(true)
			select {
			case <-releaseCarolsCall:
			case <-ctx.Done():
			}

			return offered(d, play.ActionPon, d.Default), nil
		})

		h := newHarness(t, withSeed(seedSeating(t, 0, 1, 2)), withWalls(ronAndPonWall(t)), withTiming(noWaits),
			withAgent(agent))
		conns := h.start("Alice", "Bob", "Carol")
		alice := conns[0]
		h.m.Disconnect(conns[1])
		h.m.Disconnect(conns[2])
		synctest.Wait()
		draw := lastDraw(t, alice)

		h.act(alice, discard(intOf(t, draw, wire.KeyWaitID), drawnTile(t, draw)))
		if !bobAsked.Load() || carolAsked.Load() {
			t.Fatalf("asked before the take-back: bob %v, carol %v, want bob's AI caller only",
				bobAsked.Load(), carolAsked.Load())
		}

		bob := h.reconnect("ticket-Bob")
		if !carolAsked.Load() {
			t.Fatal("carol's AI caller was not asked once bob took his seat back")
		}

		close(releaseCarolsCall)
		synctest.Wait()
		h.act(bob, answer(intOf(t, lastOpening(t, bob), wire.KeyWaitID), play.PassAction()))
		if got := len(ofEvent(alice.messages(), wire.EventRoundEnd)); got != 0 {
			t.Errorf("round ends alice saw = %d, want none from the reclaimed seat's late ron", got)
		}
		if got := len(ofEvent(alice.messages(), wire.EventMeld)); got != 1 {
			t.Errorf("melds alice saw = %d, want carol's AI pon once bob passed", got)
		}
	})
}

func TestAgent_WhenAHumanAnswersWhileAnAICallerDecides_ShouldKeepItsRequest(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		release := make(chan struct{})
		var asks atomic.Int32
		agent := stubAgent(func(ctx context.Context, d play.Decision) (play.Action, error) {
			if _, call := d.Context.(play.Call); !call {
				return d.Default, nil
			}

			asks.Add(1)
			select {
			case <-release:
			case <-ctx.Done():
			}

			return offered(d, play.ActionRon, d.Default), nil
		})

		h := newHarness(t, withSeed(seedSeating(t, 0, 1, 2)), withWalls(ronAndPonWall(t)), withTiming(noWaits),
			withAgent(agent))
		conns := h.start("Alice", "Bob", "Carol")
		alice, carol := conns[0], conns[2]
		h.m.Disconnect(conns[1])
		synctest.Wait()
		draw := lastDraw(t, alice)
		h.act(alice, discard(intOf(t, draw, wire.KeyWaitID), drawnTile(t, draw)))

		h.act(carol, answer(intOf(t, callPrompt(t, carol), wire.KeyWaitID), play.PassAction()))
		if got := asks.Load(); got != 1 {
			t.Errorf("asks of bob's AI caller after carol passed = %d, want its first request kept", got)
		}

		close(release)
		synctest.Wait()
		if got := len(ofEvent(alice.messages(), wire.EventRoundEnd)); got != 1 {
			t.Errorf("round ends alice saw = %d, want bob's AI ron", got)
		}
	})
}

func TestAgent_WhenAPonOutranksAnAIChiWhileAnAIRonIsOpen_ShouldAskTheRonCallerAtOnce(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		agent := stubAgent(func(ctx context.Context, d play.Decision) (play.Action, error) {
			if _, call := d.Context.(play.Call); call && d.Seat.Index() == 1 {
				<-ctx.Done()
			}

			return d.Default, nil
		})

		wall := fixedWall(t, [tile.SeatCount][]tile.TileID{
			junkHand(t, 2),
			copies(t, 1, "1357m2468p1346s7z"),
			slices.Concat(copies(t, 3, "1357m2468p79s6z"), copies(t, 1, "55s")),
			copies(t, 0, "123456789m111z5s"),
		}, copies(t, 3, "5s"))
		h := newHarness(t, withSeed(seedSeating(t, 0, 1, 2, 3)), withWalls(wall), withTiming(noWaits),
			withAgent(agent))
		conns := h.start("Alice", "Bob", "Carol", "Dave")
		alice, carol := conns[0], conns[2]
		h.m.Disconnect(conns[1])
		h.m.Disconnect(conns[3])
		synctest.Wait()
		draw := lastDraw(t, alice)
		h.act(alice, discard(intOf(t, draw, wire.KeyWaitID), drawnTile(t, draw)))

		pair := copies(t, 1, "55s")
		h.act(carol, messaging.GameActionMessage{
			Action: messaging.GameActionPon,
			WaitID: intOf(t, callPrompt(t, carol), wire.KeyWaitID),
			Play:   play.Some(play.PonAction([2]tile.TileID{pair[0], pair[1]})),
		})

		if got := len(ofEvent(alice.messages(), wire.EventMeld)); got != 1 {
			t.Errorf("melds alice saw once carol ponned = %d, want the pon without waiting on bob's outranked AI chi", got)
		}
	})
}

func secondSeatTsumoWall(t *testing.T) [tile.TileIDCount]tile.TileID {
	t.Helper()
	return fixedWall(t, [tile.SeatCount][]tile.TileID{
		junkHand(t, 2),
		copies(t, 0, "123456789m123p5s"),
		junkHand(t, 3),
		junkHand(t, 1),
	}, append(copies(t, 0, "1z"), copies(t, 1, "5s")...))
}

func TestAgent_WhenAnAISeatDrawsItsWinningTile_ShouldDeclareTsumoOnlyForAParticipantWhoLeft(t *testing.T) {
	for _, tc := range []struct {
		name      string
		players   []string
		wantTsumo bool
	}{
		{name: "the seat of a participant who left", players: []string{"Alice", "Bob"}, wantTsumo: true},
		{name: "a seat no participant holds", players: []string{"Alice"}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			synctest.Test(t, func(t *testing.T) {
				h := newHarness(t, withSeed(seedSeating(t, 0, 1)), withWalls(secondSeatTsumoWall(t)), withTiming(noWaits))
				conns := h.start(tc.players...)
				alice := conns[0]
				if len(conns) > 1 {
					h.m.Disconnect(conns[1])
					synctest.Wait()
				}

				draw := lastDraw(t, alice)
				h.act(alice, discard(intOf(t, draw, wire.KeyWaitID), drawnTile(t, draw)))

				var result wire.Value
				ends := ofEvent(alice.messages(), wire.EventRoundEnd)
				if len(ends) == 1 {
					result, _ = ends[0].Get(wire.KeyResultType)
				}
				if tsumo := result == wire.Int(wire.ResultTsumo); tsumo != tc.wantTsumo {
					t.Errorf("round ends = %v, want a tsumo %v", ends, tc.wantTsumo)
				}
			})
		})
	}
}
