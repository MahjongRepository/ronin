package session_test

import (
	"context"
	"encoding/json"
	"errors"
	"maps"
	"slices"
	"strings"
	"sync"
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

type fakeBots struct {
	answer func(play.Decision) (int, error)

	mu       sync.Mutex
	asked    map[tile.Seat]bots.Question
	released []string
}

func (f *fakeBots) Levels() []bots.Level { return []bots.Level{bots.Easy, bots.Medium} }

func (f *fakeBots) BinaryHash() string { return "0123456789ab" }

func (f *fakeBots) Decide(_ context.Context, question bots.Question) (int, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.asked[question.Seat] = question
	return f.answer(question.Decision)
}

func (f *fakeBots) Release(game string) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.released = append(f.released, game)
}

func (f *fakeBots) questions() map[tile.Seat]bots.Question {
	f.mu.Lock()
	defer f.mu.Unlock()
	return maps.Clone(f.asked)
}

func (f *fakeBots) askedAndReleased() (map[tile.Seat]bots.Level, []string) {
	f.mu.Lock()
	defer f.mu.Unlock()
	levels := map[tile.Seat]bots.Level{}
	for seat, question := range f.asked {
		levels[seat] = question.Level
	}

	return levels, slices.Clone(f.released)
}

func firstLegal(play.Decision) (int, error) { return 0, nil }

func aliceAgainstBots(
	t *testing.T, answer func(play.Decision) (int, error), levels ...bots.Level,
) (h *harness, alice *fakeConn, provider *fakeBots, botSeats []tile.Seat) {
	t.Helper()
	provider = &fakeBots{answer: answer, asked: map[tile.Seat]bots.Question{}}
	h = oneWallHarness(t, func(c *session.Config) { c.Bots = provider }, withSaving)
	h.createHumanPlayers(t, "user-Alice")
	err := h.m.CreatePendingGame(testGameID, specs("Alice"), levels, session.SeatingShuffled, play.RulesetRonin4P,
		session.GameSettings{})
	if err != nil {
		t.Fatalf("CreatePendingGame error = %v", err)
	}

	_, _, botSeats = session.SeatPlayers(testGameID, []string{"Alice"}, levels, seedSeating(t, 0, 1),
		session.SeatingShuffled, play.RulesetRonin4P)
	return h, h.join("Alice"), provider, botSeats
}

func TestServerBots_WhenAHumanPlaysThreeToTheEnd_ShouldNameThemKeepTheGameCountItsStatsAndReleaseThem(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		h, alice, provider, botSeats := aliceAgainstBots(t, firstLegal, bots.Easy, bots.Medium, bots.Easy)
		if _, released := provider.askedAndReleased(); len(released) != 0 {
			t.Errorf("released before the game ended: %v", released)
		}

		sleep(3 * time.Hour)
		if code, closed := alice.closeCode(); !closed || code != session.CloseGameEnded {
			t.Fatalf("alice close = %v, %v, want 1000", code, closed)
		}

		wantNames := map[int]string{0: "Alice"}
		wantAsked := map[tile.Seat]bots.Level{}
		for i, bot := range []struct {
			name  string
			level bots.Level
		}{{"ai-easy-1", bots.Easy}, {"ai-medium-1", bots.Medium}, {"ai-easy-2", bots.Easy}} {
			wantNames[botSeats[i].Index()] = bot.name
			wantAsked[botSeats[i]] = bot.level
		}

		asked, released := provider.askedAndReleased()
		if !maps.Equal(asked, wantAsked) {
			t.Errorf("levels asked by seat = %v, want %v", asked, wantAsked)
		}
		if !slices.Equal(released, []string{testGameID}) {
			t.Errorf("released games = %v, want %s once", released, testGameID)
		}

		names := map[int]string{}
		seated, _ := ofEvent(h.replay(t), wire.EventGameStarted)[0].Get(wire.KeyPlayers)
		for _, entry := range seated.(wire.Array) {
			player := entry.(wire.Map)
			seat := intOf(t, player, wire.KeySeat)
			name, _ := player.Get(wire.KeyName)
			names[seat] = string(name.(wire.Str))
			if isAI, _ := player.Get(wire.KeyAIPlayer); isAI != wire.Int(min(seat, 1)) {
				t.Errorf("seat %d AI flag = %v", seat, isAI)
			}
		}
		if diff := cmp.Diff(wantNames, names); diff != "" {
			t.Errorf("replay names by seat (-want +got):\n%s", diff)
		}

		_, data := h.playedGame(t)
		var row struct {
			Standings []struct {
				Seat   int    `json:"seat"`
				UserID string `json:"user_id"`
			} `json:"standings"`
		}
		err := json.Unmarshal([]byte(data), &row)
		if err != nil {
			t.Fatalf("data %s: %v", data, err)
		}

		for _, s := range row.Standings {
			if (s.Seat == 0) != (s.UserID == "user-Alice") || (s.Seat != 0 && s.UserID != "") {
				t.Errorf("standing = %+v, want a user id on Alice's seat 0 alone", s)
			}
		}

		h.assertCompletedWithStats(t, "user-Alice")
	})
}

func TestServerBots_WhenAllAreOfOneLevel_ShouldCountTheGameAgainstThatLevel(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		h, _, _, _ := aliceAgainstBots(t, firstLegal, bots.Easy, bots.Easy, bots.Easy)
		sleep(3 * time.Hour)

		var category string
		err := h.openDB(t).QueryRowContext(t.Context(),
			"SELECT group_concat(user_id || ' ' || opponents ORDER BY user_id) FROM player_stats").Scan(&category)
		if err != nil || category != "ai-easy mixed,user-Alice easy" {
			t.Errorf("player_stats categories = %q (%v), want user-Alice's game against easy bots and theirs against mixed", category, err)
		}
	})
}

func TestServerBots_WhenTheHumanLeaves_ShouldNotBeAskedForTheirSeat(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		h, alice, provider, botSeats := aliceAgainstBots(t, firstLegal, bots.Easy, bots.Medium, bots.Easy)

		h.m.Disconnect(alice, session.DropClientClosed)
		sleep(3 * time.Hour)

		if reason, _ := h.playedGame(t); reason.String != "completed" {
			t.Errorf("end_reason = %q, want completed", reason.String)
		}

		asked, _ := provider.askedAndReleased()
		if _, alices := asked[tile.Seat{}]; alices || len(asked) != len(botSeats) {
			t.Errorf("seats the bots were asked for = %v, want only their own %v", asked, botSeats)
		}
	})
}

func TestServerBots_WhenTheProviderAnswersAnIndexTooLarge_ShouldPlayOnToTheEnd(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		tooLarge := func(d play.Decision) (int, error) { return len(d.Legal), nil }
		h, _, _, _ := aliceAgainstBots(t, tooLarge, bots.Easy, bots.Medium, bots.Easy)

		sleep(3 * time.Hour)

		if reason, _ := h.playedGame(t); reason.String != "completed" {
			t.Errorf("end_reason = %q, want completed", reason.String)
		}
		if !strings.Contains(h.logs.String(), "AI agent answer unusable") {
			t.Error("no fallback warning was logged")
		}
	})
}

func TestServerBots_WhenABotPons_ShouldPlayPickedCopiesNotTheOnesItNamed(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		provider := &fakeBots{asked: map[tile.Seat]bots.Question{}, answer: func(d play.Decision) (int, error) {
			return slices.Index(d.Legal, offered(d, play.ActionPon, d.Default)), nil
		}}
		h := newHarness(t, withSeed(seedSeating(t, 0)), withWalls(threeDragonCopiesWall(t)), withTiming(noWaits),
			func(c *session.Config) {
				c.Bots = provider
				c.Pick = func(n int) int { return n / 2 }
			})
		err := h.m.CreatePendingGame(testGameID, specs("Alice"), []bots.Level{bots.Easy, bots.Easy, bots.Easy},
			session.SeatingShuffled, play.RulesetRonin4P, session.GameSettings{})
		if err != nil {
			t.Fatalf("CreatePendingGame error = %v", err)
		}

		alice := h.join("Alice")
		draw := lastDraw(t, alice)
		h.act(alice, discard(intOf(t, draw, wire.KeyWaitID), drawnTile(t, draw)))

		melds := ofEvent(alice.messages(), wire.EventMeld)
		if len(melds) != 1 {
			t.Fatalf("melds alice saw = %d, want the bot's pon", len(melds))
		}

		held := copies(t, 1, "555z")
		meld, err := wire.UnpackMeld(intOf(t, melds[0], wire.KeyPackedMeld))
		if err != nil || slices.Contains(meld.Tiles, held[0]) || !slices.Contains(meld.Tiles, held[1]) ||
			!slices.Contains(meld.Tiles, held[2]) {
			t.Errorf("pon tiles = %v (%v), want the picked copies %d and %d, not the first in hand order %d",
				meld.Tiles, err, held[1].Index(), held[2].Index(), held[0].Index())
		}
	})
}

func withMoveDelay(d time.Duration) option {
	return withMoveDelays(func(session.MovePace) time.Duration { return d })
}

func withMoveDelays(delay func(session.MovePace) time.Duration) option {
	return func(c *session.Config) {
		c.MoveDelay = func(pace session.MovePace, _ time.Duration) time.Duration { return delay(pace) }
	}
}

func TestMoveDelay_WhenBotsAreOfferedADiscard_ShouldTakeEachCallInItsOwnTimeAndLetTheEngineSettleThem(t *testing.T) {
	takes := func(kinds ...play.ActionKind) stubAgent {
		return func(_ context.Context, d play.Decision) (play.Action, error) {
			for _, kind := range kinds {
				if action := offered(d, kind, d.Default); action != d.Default {
					return action, nil
				}
			}

			return d.Default, nil
		}
	}

	const ronTime, callTime = time.Second, 3 * time.Second
	for _, tc := range []struct {
		name  string
		wall  func(*testing.T) [tile.TileIDCount]tile.TileID
		agent stubAgent
		want  wire.EventType
		after time.Duration
	}{
		{name: "two calls", wall: chiAndPonWall, agent: takes(play.ActionChi, play.ActionPon), want: wire.EventMeld, after: callTime},
		{
			name: "a ron over an earlier seat's slower chi", wall: chiThenRonWall, agent: takes(play.ActionRon, play.ActionChi),
			want: wire.EventRoundEnd, after: ronTime,
		},
		{
			name: "a ron for a failed bot", wall: ronAndPonWall, want: wire.EventRoundEnd, after: ronTime,
			agent: func(_ context.Context, d play.Decision) (play.Action, error) {
				return d.Default, errors.New("worker lost")
			},
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			synctest.Test(t, func(t *testing.T) {
				h := newHarness(t, withSeed(seedSeating(t, 0)), withWalls(tc.wall(t)), withTiming(noWaits), withAgent(tc.agent),
					withMoveDelays(func(pace session.MovePace) time.Duration {
						return map[session.MovePace]time.Duration{session.PaceCall: callTime, session.PaceRon: ronTime}[pace]
					}))
				alice := h.start("Alice")[0]
				h.act(alice, defaultAnswer(t, lastDraw(t, alice)))

				sleep(tc.after - time.Millisecond)
				if got := len(ofEvent(alice.messages(), tc.want)); got != 0 {
					t.Fatal("the bots' answer showed before its time")
				}

				sleep(time.Millisecond)
				if got := len(ofEvent(alice.messages(), tc.want)); got != 1 {
					t.Errorf("outcomes alice saw %v after her discard = %d, want 1", tc.after, got)
				}
			})
		})
	}
}

func TestMoveDelay_WhenAHumanAnswersWhileABotsCallIsHeld_ShouldKeepItUnlessOutranked(t *testing.T) {
	pair := copies(t, 1, "55s")
	for _, tc := range []struct {
		name       string
		carols     messaging.GameActionMessage
		wantAtOnce int
		wantKind   play.MeldKind
	}{
		{
			name:     "a pass",
			carols:   messaging.GameActionMessage{Action: messaging.GameActionPass, Play: play.Some(play.PassAction())},
			wantKind: play.MeldChi,
		},
		{
			name: "a pon",
			carols: messaging.GameActionMessage{
				Action: messaging.GameActionPon, Play: play.Some(play.PonAction([2]tile.TileID{pair[0], pair[1]})),
			},
			wantAtOnce: 1, wantKind: play.MeldPon,
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			synctest.Test(t, func(t *testing.T) {
				h := newHarness(t, withSeed(seedSeating(t, 0, 2)), withWalls(chiAndPonWall(t)), withTiming(noWaits),
					withAgent(func(_ context.Context, d play.Decision) (play.Action, error) {
						return offered(d, play.ActionChi, d.Default), nil
					}), withMoveDelay(2*time.Second))
				conns := h.start("Alice", "Carol")
				alice, carol := conns[0], conns[1]
				h.act(alice, defaultAnswer(t, lastDraw(t, alice)))

				sleep(time.Second)
				tc.carols.WaitID = intOf(t, callPrompt(t, carol), wire.KeyWaitID)
				h.act(carol, tc.carols)
				if got := len(ofEvent(alice.messages(), wire.EventMeld)); got != tc.wantAtOnce {
					t.Fatalf("melds alice saw once carol answered = %d, want %d", got, tc.wantAtOnce)
				}

				sleep(time.Second)
				melds := ofEvent(alice.messages(), wire.EventMeld)
				if len(melds) != 1 {
					t.Fatalf("melds alice saw once the bot's call was due = %d, want 1", len(melds))
				}

				meld, err := wire.UnpackMeld(intOf(t, melds[0], wire.KeyPackedMeld))
				if err != nil || meld.Kind != tc.wantKind {
					t.Errorf("meld = %+v (%v), want kind %d", meld, err, tc.wantKind)
				}
			})
		})
	}
}

func TestMoveDelay_WhenAHumanOutranksABotsHeldCall_ShouldLeaveTheBotsNextTurnUndelayed(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		h := newHarness(t, withSeed(seedSeating(t, 0, 2)), withWalls(chiAndPonWall(t)), withTiming(noWaits),
			withAgent(func(_ context.Context, d play.Decision) (play.Action, error) {
				return offered(d, play.ActionChi, d.Default), nil
			}), withMoveDelays(func(pace session.MovePace) time.Duration {
				return map[session.MovePace]time.Duration{session.PaceCall: 3 * time.Second}[pace]
			}))
		conns := h.start("Alice", "Carol")
		alice, carol := conns[0], conns[1]
		h.act(alice, defaultAnswer(t, lastDraw(t, alice)))

		pair := copies(t, 1, "55s")
		h.act(carol, messaging.GameActionMessage{
			Action: messaging.GameActionPon,
			WaitID: intOf(t, callPrompt(t, carol), wire.KeyWaitID),
			Play:   play.Some(play.PonAction([2]tile.TileID{pair[0], pair[1]})),
		})
		h.act(carol, discard(intOf(t, lastOpening(t, carol), wire.KeyWaitID), copies(t, 3, "6z")[0]))
		h.act(alice, defaultAnswer(t, callPrompt(t, alice)))
		h.act(alice, discard(intOf(t, lastDraw(t, alice), wire.KeyWaitID), copies(t, 2, "7z")[0]))

		if got := len(ofEvent(alice.messages(), wire.EventDiscard)); got != 5 {
			t.Errorf("discards alice saw once she played = %d, want 5: hers, carol's, a bot's, hers and bob's at once", got)
		}
	})
}

func TestMoveDelay_WhenTheGameIsTurbo_ShouldBeDrawnForItsOwnTurnTime(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		seed := seedSeating(t, 0)
		h := newHarness(t, withSeed(seed), withWalls(shuffledWall(seed, 0)), withTiming(noWaits), func(c *session.Config) {
			c.MoveDelay = func(_ session.MovePace, baseTurn time.Duration) time.Duration { return baseTurn }
		})
		alice := startTurbo(t, h, "Alice")[0]
		h.act(alice, defaultAnswer(t, lastDraw(t, alice)))

		sleep(time.Second - time.Millisecond)
		before := len(ofEvent(alice.messages(), wire.EventDiscard))
		sleep(time.Millisecond)
		if after := len(ofEvent(alice.messages(), wire.EventDiscard)); before != 1 || after != 2 {
			t.Errorf("discards just before and at turbo's 1 s = %d and %d, want 1 and 2", before, after)
		}
	})
}
