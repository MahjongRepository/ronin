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

	"github.com/MahjongRepository/ronin/backend/game/internal/bots"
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

type stubBots struct {
	bots.Defaults
	agent stubAgent
}

func (b stubBots) Decide(ctx context.Context, question bots.Question) (int, error) {
	action, err := b.agent(ctx, question.Decision)
	return slices.Index(question.Decision.Legal, action), err
}

func withAgent(agent stubAgent) option {
	return func(c *session.Config) { c.Agent, c.Bots = agent, stubBots{agent: agent} }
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
			after:        harnessBaseTurn,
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

				fellBack := strings.Contains(h.logs.String(), "AI agent answer unusable")
				if fellBack != tc.wantFallback {
					t.Errorf("fallback warning logged = %v, want %v", fellBack, tc.wantFallback)
				}
			})
		})
	}
}

func TestAgent_WhenACallersSeatIsTakenBackDuringItsRequest_ShouldKeepTheOtherCallersRequestAndDropTheLateOne(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		releaseCarolsCall := make(chan struct{})
		var bobAsks, carolAsks atomic.Int32
		agent := stubAgent(func(ctx context.Context, d play.Decision) (play.Action, error) {
			if _, call := d.Context.(play.Call); !call {
				return d.Default, nil
			}

			if d.Seat.Index() == 1 {
				bobAsks.Add(1)
				<-ctx.Done()
				return offered(d, play.ActionChi, d.Default), nil
			}

			carolAsks.Add(1)
			select {
			case <-releaseCarolsCall:
			case <-ctx.Done():
			}

			return offered(d, play.ActionPon, d.Default), nil
		})

		h := newHarness(t, withSeed(seedSeating(t, 0, 1)), withWalls(chiAndPonWall(t)), withTiming(noWaits),
			withAgent(agent))
		conns := h.start("Alice", "Bob")
		alice := conns[0]
		h.m.Disconnect(conns[1], session.DropClientClosed)
		synctest.Wait()
		draw := lastDraw(t, alice)

		h.act(alice, discard(intOf(t, draw, wire.KeyWaitID), drawnTile(t, draw)))
		if bobAsks.Load() != 1 || carolAsks.Load() != 1 {
			t.Fatalf("asks before the take-back: bob %d, carol %d, want both AI callers asked at once",
				bobAsks.Load(), carolAsks.Load())
		}

		bob := h.reconnect("ticket-Bob")

		h.act(bob, answer(intOf(t, lastOpening(t, bob), wire.KeyWaitID), play.PassAction()))
		if got := len(ofEvent(bob.messages(), wire.EventError)); got != 0 {
			t.Errorf("errors for bob's pass on his reclaimed prompt = %d, want none: his AI's late chi took it", got)
		}

		close(releaseCarolsCall)
		synctest.Wait()
		if got := carolAsks.Load(); got != 1 {
			t.Errorf("asks of carol's AI caller = %d, want its first request kept", got)
		}

		melds := ofEvent(alice.messages(), wire.EventMeld)
		if len(melds) != 1 {
			t.Fatalf("melds alice saw = %d, want carol's AI pon only, not the reclaimed seat's late chi", len(melds))
		}

		meld, err := wire.UnpackMeld(intOf(t, melds[0], wire.KeyPackedMeld))
		if err != nil || meld.Kind != play.MeldPon || meld.Caller.Index() != 2 {
			t.Errorf("meld alice saw = %+v (%v), want carol's AI pon", meld, err)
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

		h := newHarness(t, withSeed(seedSeating(t, 0, 2)), withWalls(ronAndPonWall(t)), withTiming(noWaits),
			withAgent(agent))
		conns := h.start("Alice", "Carol")
		alice, carol := conns[0], conns[1]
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

func TestAgent_WhenAHumanPonsWhileAnAIRonIsUndecided_ShouldShowThePonOnceTheRonPassesWithoutTheOutrankedAIChi(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		ronPasses := make(chan struct{})
		agent := stubAgent(func(ctx context.Context, d play.Decision) (play.Action, error) {
			_, call := d.Context.(play.Call)
			switch {
			case call && d.Seat.Index() == 1:
				<-ctx.Done()
			case call && d.Seat.Index() == 3:
				<-ronPasses
			}

			return d.Default, nil
		})

		wall := fixedWall(t, [tile.MaxSeats][]tile.TileID{
			junkHand(t, 2),
			copies(t, 1, "1357m2468p1346s7z"),
			slices.Concat(copies(t, 3, "1357m2468p79s6z"), copies(t, 1, "55s")),
			copies(t, 0, "123456789m111z5s"),
		}, copies(t, 3, "5s"))
		h := newHarness(t, withSeed(seedSeating(t, 0, 2)), withWalls(wall), withTiming(noWaits),
			withAgent(agent))
		conns := h.start("Alice", "Carol")
		alice, carol := conns[0], conns[1]
		draw := lastDraw(t, alice)
		h.act(alice, discard(intOf(t, draw, wire.KeyWaitID), drawnTile(t, draw)))

		pair := copies(t, 1, "55s")
		h.act(carol, messaging.GameActionMessage{
			Action: messaging.GameActionPon,
			WaitID: intOf(t, callPrompt(t, carol), wire.KeyWaitID),
			Play:   play.Some(play.PonAction([2]tile.TileID{pair[0], pair[1]})),
		})

		if got := len(ofEvent(alice.messages(), wire.EventMeld)); got != 0 {
			t.Fatalf("melds alice saw while the AI ron was undecided = %d, want none", got)
		}

		close(ronPasses)
		synctest.Wait()
		if got := len(ofEvent(alice.messages(), wire.EventMeld)); got != 1 {
			t.Errorf("melds alice saw once the AI ron passed = %d, want the pon without waiting on bob's outranked AI chi", got)
		}
	})
}

func secondSeatTsumoWall(t *testing.T) [tile.TileIDCount]tile.TileID {
	t.Helper()
	return fixedWall(t, [tile.MaxSeats][]tile.TileID{
		junkHand(t, 2),
		copies(t, 0, "123456789m123p5s"),
		junkHand(t, 3),
		junkHand(t, 1),
	}, append(copies(t, 0, "1z"), copies(t, 1, "5s")...))
}

func TestAgent_WhenAnAISeatIsOfferedAWin_ShouldDeclareItForAParticipantWhoLeftOrAFailedBotOnly(t *testing.T) {
	for _, tc := range []struct {
		name    string
		wall    func(*testing.T) [tile.TileIDCount]tile.TileID
		players []string
		botErr  error
		want    wire.Value
	}{
		{
			name: "tsumo for a participant who left", wall: secondSeatTsumoWall, players: []string{"Alice", "Bob"},
			want: wire.Int(wire.ResultTsumo),
		},
		{
			name: "ron for a participant who left", wall: ronAndPonWall, players: []string{"Alice", "Bob"},
			want: wire.Int(wire.ResultRon),
		},
		{name: "tsumo for a bot's seat", wall: secondSeatTsumoWall, players: []string{"Alice"}},
		{name: "ron for a bot's seat", wall: ronAndPonWall, players: []string{"Alice"}},
		{
			name: "tsumo for a failed bot", wall: secondSeatTsumoWall, players: []string{"Alice"},
			botErr: errors.New("worker lost"), want: wire.Int(wire.ResultTsumo),
		},
		{
			name: "ron for a failed bot", wall: ronAndPonWall, players: []string{"Alice"},
			botErr: errors.New("worker lost"), want: wire.Int(wire.ResultRon),
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			synctest.Test(t, func(t *testing.T) {
				h := newHarness(t, withSeed(seedSeating(t, 0, 1)), withWalls(tc.wall(t)), withTiming(noWaits),
					withAgent(func(_ context.Context, d play.Decision) (play.Action, error) { return d.Default, tc.botErr }))
				conns := h.start(tc.players...)
				alice := conns[0]
				if len(conns) > 1 {
					h.m.Disconnect(conns[1], session.DropClientClosed)
					synctest.Wait()
				}

				draw := lastDraw(t, alice)
				h.act(alice, discard(intOf(t, draw, wire.KeyWaitID), drawnTile(t, draw)))
				if got := roundEndResult(t, alice); got != tc.want {
					t.Errorf("round end result = %v, want %v", got, tc.want)
				}
			})
		})
	}
}
