package seam_test

import (
	"slices"
	"testing"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
)

const (
	maxRoundSteps = 200
	maxGameSteps  = 20000
)

func tsumogiriAgents() agents {
	return agents{tsumogiri{}, tsumogiri{}, tsumogiri{}, tsumogiri{}}
}

func TestDefaultAction_WhenPlayedByEveryAwaitedSeatThroughASeededRound_ShouldBeAcceptedAndKeepEveryTileOwned(t *testing.T) {
	g, _ := newGame(t, seededSetup(t, "ab"))
	assertEqual(t, "invariants at the start", g.CheckInvariants(), nil)

	steps := 0
	for {
		var seats []tile.Seat
		switch awaiting := g.Awaiting().(type) {
		case play.AwaitingDealt:
			g, _ = begun(t, g)
			continue
		case play.AwaitingTurn:
			seats = []tile.Seat{awaiting.Seat}
		case play.AwaitingCall:
			seats = awaiting.Seats
		case play.AwaitingRoundOver, play.AwaitingGameOver:
		}

		if len(seats) == 0 {
			break
		}

		for _, s := range seats {
			if steps >= maxRoundSteps {
				t.Fatalf("the round did not end in %d steps", maxRoundSteps)
			}

			decision, ok := g.Decision(s)
			if !ok || !slices.Contains(decision.Legal, decision.Default) {
				t.Fatalf("step %d: seat %d has no decision with a legal default", steps, s.Index())
			}

			g, _ = act(t, g, s, decision.Default)
			if err := g.CheckInvariants(); err != nil {
				t.Fatalf("after step %d: %v", steps, err)
			}

			steps++
		}
	}

	assertEqual[play.Awaiting](t, "awaiting", g.Awaiting(), play.AwaitingRoundOver{})
}

func TestPlayGame_WhenItsFixedWallsRunOut_ShouldEndTheGame(t *testing.T) {
	g, initial := newGame(t, fixedSetup(t, notenWall(t)))

	standings, err := playGame(&g, initial, tsumogiriAgents(), noSink{}, maxRoundSteps)
	assertEqual(t, "error", err, nil)
	assertEqual(t, "cause", standings.Cause, play.EndFixedWallsDealt)
	assertEqual(t, "rounds", len(g.View(seat(t, 0)).Record.History), 1)
}
