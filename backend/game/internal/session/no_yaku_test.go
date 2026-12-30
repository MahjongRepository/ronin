package session_test

import (
	"testing"
	"testing/synctest"

	"github.com/google/go-cmp/cmp"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
	"github.com/MahjongRepository/ronin/backend/game/internal/session"
	"github.com/MahjongRepository/ronin/backend/game/internal/wire"
)

func TestNoYaku_WhenTheHandWaitsWithoutAYaku_ShouldTellItsSeatInAGameWithHintsOnly(t *testing.T) {
	const twoSou, fiveSou, white = 19, 22, 31
	noYaku := wire.Array{wire.Int(twoSou), wire.Int(fiveSou)}
	tests := []struct {
		name         string
		hints        bool
		wantOnTurn   wire.Value
		wantSnapshot wire.Value
	}{
		{
			name: "hints", hints: true,
			wantOnTurn: wire.Array{wire.Array{wire.Int(white), wire.Int(twoSou), wire.Int(fiveSou)}}, wantSnapshot: noYaku,
		},
		{name: "no hints"},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			synctest.Test(t, func(t *testing.T) {
				wall := fixedWall(t, [tile.MaxSeats][]tile.TileID{
					copies(t, 0, "123m456p789s2255s"), junkHand(t, 1), junkHand(t, 2), junkHand(t, 3),
				}, copies(t, 0, "5z"))
				h := newHarness(t, withSeed(seedSeating(t, 0)), withWalls(wall), withTiming(noStartPause))
				err := h.m.CreatePendingGame(testGameID, specs("Alice"), easyBots(3), session.SeatingShuffled,
					play.RulesetRonin4P, session.GameSettings{Hints: play.Some(tc.hints)})
				if err != nil {
					t.Fatalf("CreatePendingGame error = %v", err)
				}

				alice := h.join("Alice")
				opening := lastDraw(t, alice)
				h.act(alice, discard(lastWaitID(t, alice), drawnTile(t, opening)))
				back := h.reconnect("ticket-Alice")

				onTurn, _ := opening.Get(wire.KeyNoYakuDiscards)
				if diff := cmp.Diff(tc.wantOnTurn, onTurn); diff != "" {
					t.Errorf("the turn's no-yaku discards differ (-want +got):\n%s", diff)
				}

				settled, _ := reconnected(t, back).Get(wire.KeyNoYakuWaits)
				if diff := cmp.Diff(tc.wantSnapshot, settled); diff != "" {
					t.Errorf("the snapshot's no-yaku waits differ (-want +got):\n%s", diff)
				}
			})
		})
	}
}
