package session_test

import (
	"context"
	"maps"
	"testing"
	"testing/synctest"
	"time"

	"github.com/google/go-cmp/cmp"

	"github.com/MahjongRepository/ronin/backend/game/internal/bots"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
	"github.com/MahjongRepository/ronin/backend/game/internal/session"
	"github.com/MahjongRepository/ronin/backend/game/internal/wire"
	"github.com/MahjongRepository/ronin/backend/internal/character"
)

func (h *harness) sticker(conn *fakeConn, sticker int) {
	h.m.Sticker(conn, sticker)
	synctest.Wait()
}

func stickerShown(seat int, characterID character.ID, sticker int) wire.Map {
	return wire.Map{
		{Key: wire.KeySessionType, Value: wire.Str("sticker")},
		{Key: wire.KeySeat, Value: wire.Int(seat)},
		{Key: wire.KeyCharacter, Value: wire.Int(characterID)},
		{Key: wire.KeySticker, Value: wire.Int(sticker)},
	}
}

func TestSticker_WhenSeatsSendKnownUnknownAndEarlyIDs_ShouldBroadcastEachSendersCharacterRefuseTheUnknownAndHoldNineSeconds(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		seed := seedSeating(t, 0, 1)
		h := newHarness(t, withSeed(seed), withWalls(shuffledWall(seed, 0)), withTiming(noStartPause))
		players := specs("Alice", "Bob")
		players[1].Character = play.Some(character.Hiroshi)
		err := h.m.CreatePendingGame(testGameID, players, easyBots(2), session.SeatingShuffled, play.RulesetRonin4P, session.GameSettings{})
		if err != nil {
			t.Fatalf("CreatePendingGame error = %v", err)
		}
		alice, bob := h.join("Alice"), h.join("Bob")

		h.sticker(alice, 3)
		h.sticker(bob, 7)
		if got := ofSession(alice.messages(), "sticker"); len(got) != 1 {
			t.Errorf("alice got %d stickers after bob's unknown id, want only her own", len(got))
		}
		if got := sessionErrorCode(t, bob); got != wire.Str("invalid_message") {
			t.Errorf("bob's unknown id got session error %v, want invalid_message", got)
		}

		h.sticker(bob, 5)
		want := []wire.Map{stickerShown(0, character.Yuki, 3), stickerShown(1, character.Hiroshi, 5)}
		for _, conn := range []*fakeConn{alice, bob} {
			if diff := cmp.Diff(want, ofSession(conn.messages(), "sticker")); diff != "" {
				t.Errorf("%s stickers differ (-want +got):\n%s", conn.id, diff)
			}
		}

		sleep(9*time.Second - time.Millisecond)
		h.sticker(alice, 4)
		if got := ofSession(bob.messages(), "sticker"); len(got) != 2 {
			t.Errorf("bob got %d stickers after alice's early send, want 2", len(got))
		}
		if got := ofSession(alice.messages(), "session_error"); len(got) != 0 {
			t.Errorf("alice's early send got session errors %v, want none", got)
		}

		sleep(time.Millisecond)
		h.sticker(alice, 4)
		want = append(want, stickerShown(0, character.Yuki, 4))
		if diff := cmp.Diff(want, ofSession(bob.messages(), "sticker")); diff != "" {
			t.Errorf("bob's stickers at 9 s differ (-want +got):\n%s", diff)
		}
	})
}

func TestBotSticker_WhenBotsPlayAGame_ShouldComeInTheirPickedCharacterFromEasyAndMediumBotsAFewTimesAndNeverOnTurbo(t *testing.T) {
	for _, tc := range []struct {
		name     string
		levels   []bots.Level
		settings session.GameSettings
		perBot   int
	}{
		{name: "easy bots", levels: easyBots(3), perBot: 3},
		{name: "easy bots on turbo", levels: easyBots(3), settings: session.GameSettings{Turbo: true}},
		{name: "a test game", settings: session.GameSettings{TestPlay: true}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			synctest.Test(t, func(t *testing.T) {
				seed := seedSeating(t, 0)
				h := newHarness(t, withSeed(seed), withWalls(shuffledWall(seed, 0)), func(c *session.Config) {
					c.BotSticker = func() play.Option[time.Duration] { return play.Some(2 * time.Second) }
					c.Pick = func(n int) int { return n - 1 }
				})
				err := h.m.CreatePendingGame(testGameID, specs("Alice"), tc.levels, session.SeatingShuffled,
					play.RulesetRonin4P, tc.settings)
				if err != nil {
					t.Fatalf("CreatePendingGame error = %v", err)
				}

				alice := h.join("Alice")
				sleep(3 * time.Hour)

				seated, _ := ofEvent(alice.messages(), wire.EventGameStarted)[0].Get(wire.KeyPlayers)
				for _, entry := range seated.(wire.Array) {
					player := entry.(wire.Map)
					if intOf(t, player, wire.KeyAIPlayer) == 0 {
						continue
					}

					if got := intOf(t, player, wire.KeyCharacter); got != int(character.Hiroshi) {
						t.Errorf("character of the bot in seat %d = %d, want the picked %d",
							intOf(t, player, wire.KeySeat), got, character.Hiroshi)
					}
				}

				bySeat := map[int]int{}
				for _, sticker := range ofSession(alice.messages(), "sticker") {
					bySeat[intOf(t, sticker, wire.KeySeat)]++
					if got := intOf(t, sticker, wire.KeyCharacter); got != int(character.Hiroshi) {
						t.Errorf("character of a bot's sticker = %d, want the picked %d", got, character.Hiroshi)
					}
				}

				want := map[int]int{}
				if tc.perBot > 0 {
					want = map[int]int{1: tc.perBot, 2: tc.perBot, 3: tc.perBot}
				}
				if !maps.Equal(bySeat, want) {
					t.Errorf("stickers alice got by seat = %v, want %v", bySeat, want)
				}
			})
		})
	}
}

func TestBotSticker_WhenItsDiscardEndsTheHand_ShouldShowDuringTheHoldAndNeverAfterTheResult(t *testing.T) {
	const hold = 2 * time.Second
	for _, tc := range []struct {
		name    string
		dealers int
		result  wire.EventType
		after   time.Duration
		want    int
	}{
		{name: "due while the game's end is held", dealers: 1000, result: wire.EventGameEnd, after: hold - time.Millisecond, want: 1},
		{name: "due once a round's result is shown", dealers: 25000, result: wire.EventRoundEnd, after: hold + time.Millisecond},
	} {
		t.Run(tc.name, func(t *testing.T) {
			synctest.Test(t, func(t *testing.T) {
				others := (100_000 - tc.dealers) / 3
				h := newHarness(t, withSeed(seedSeating(t, 3)), withTiming(noWaits), withDiscardHold(hold),
					withAgent(func(_ context.Context, d play.Decision) (play.Action, error) {
						return offered(d, play.ActionRon, d.Default), nil
					}),
					func(c *session.Config) {
						c.BotSticker = func() play.Option[time.Duration] { return play.Some(tc.after) }
						c.Setup = func(engine.Seed, play.Ruleset) engine.Setup {
							return engine.Setup{
								Walls: play.Fixed{Walls: [][tile.TileIDCount]tile.TileID{doubleRonWall(t)}},
								Start: play.Some(play.StartPosition{Scores: [tile.MaxSeats]int{tc.dealers, others, others, others}}),
							}
						}
					})
				alice := h.start("Alice")[0]

				sleep(hold - time.Millisecond)
				if got := len(ofEvent(alice.messages(), tc.result)); got != 0 {
					t.Fatalf("results alice saw during the hold = %d, want none", got)
				}
				if got := len(ofSession(alice.messages(), "sticker")); got != tc.want {
					t.Errorf("stickers alice got during the hold = %d, want %d", got, tc.want)
				}

				sleep(time.Second)
				if got := len(ofEvent(alice.messages(), tc.result)); got != 1 {
					t.Fatalf("results alice saw after the hold = %d, want 1", got)
				}
				if got := len(ofSession(alice.messages(), "sticker")); got != tc.want {
					t.Errorf("stickers alice got in all = %d, want %d", got, tc.want)
				}
			})
		})
	}
}

func TestSticker_WhenAPlayerSendsItWhileTheGamesEndIsHeld_ShouldShowItAsDuringAnyOtherHold(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		h, alice, bob, _ := heldGameEnd(t)

		h.sticker(alice, 3)
		if got := len(ofEvent(alice.messages(), wire.EventGameEnd)); got != 0 {
			t.Fatalf("game ends alice saw before her sticker = %d, want the end still held", got)
		}
		for _, conn := range []*fakeConn{alice, bob} {
			want := []wire.Map{stickerShown(0, character.Yuki, 3)}
			if diff := cmp.Diff(want, ofSession(conn.messages(), "sticker")); diff != "" {
				t.Errorf("%s stickers differ (-want +got):\n%s", conn.id, diff)
			}
		}
	})
}
