package seam_test

import (
	"fmt"
	"strconv"
	"testing"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
)

const (
	sanmaSelfPlayGames         = 30
	sanmaTablePoints           = 105000
	drawsToASanmaExhaustiveEnd = 55
)

type sanmaDrawCounter struct {
	draws, rinshanDraws           int
	exhausted, exhaustedAfterKans int
}

func (c *sanmaDrawCounter) record(emitted play.Emitted) error {
	if _, started := emitted.Event.(play.RoundStarted); started {
		c.draws, c.rinshanDraws = 0, 0
	}

	if drew, ok := emitted.Event.(play.Drew); ok {
		c.draws++
		if drew.Rinshan {
			c.rinshanDraws++
		}
	}

	ended, ok := emitted.Event.(play.RoundEnded)
	if !ok {
		return nil
	}

	if _, exhausted := ended.Result.(play.ExhaustiveDraw); !exhausted {
		return nil
	}

	c.exhausted++
	if c.rinshanDraws > 0 {
		c.exhaustedAfterKans++
	}

	if c.draws != drawsToASanmaExhaustiveEnd {
		return fmt.Errorf("the hand was exhausted after %d draws, want %d", c.draws, drawsToASanmaExhaustiveEnd)
	}

	return nil
}

func TestSanmaGames_WhenPlayedByAFixedPolicy_ShouldKeepEveryInvariantAndExhaustAHandInFiftyFiveDraws(t *testing.T) {
	counters := make([]sanmaDrawCounter, sanmaSelfPlayGames)
	t.Run("games", func(t *testing.T) {
		for number := range uint64(sanmaSelfPlayGames) {
			t.Run(strconv.FormatUint(number, 10), func(t *testing.T) {
				t.Parallel()
				seed := selfPlaySeed(number)
				g, initial := newGame(t, engine.Setup{Ruleset: play.RulesetSanma, Walls: play.Seeded{Seed: seed}})
				var seated agents
				for s := range tile.ThreePlayer.Seats() {
					seated = append(seated, &shantenCaller{
						random: newRandomLegal(number*tile.MaxSeats + uint64(s.Index())),
						seen:   play.SeatRecord{Seat: s},
					})
				}

				standings, err := playGameChecked(&g, initial, seated, &counters[number], selfPlayMaxSteps)
				if err != nil {
					t.Fatalf("seed %v: %v", seed, err)
				}

				assertEqual(t, "final score total", scoreTotal(standings.Scores), sanmaTablePoints)
			})
		}
	})

	exhausted, exhaustedAfterKans := 0, 0
	for _, c := range counters {
		exhausted += c.exhausted
		exhaustedAfterKans += c.exhaustedAfterKans
	}

	if exhausted == exhaustedAfterKans || exhaustedAfterKans == 0 {
		t.Errorf("%d hands were exhausted, %d of them after a kan; want some with and some without", exhausted, exhaustedAfterKans)
	}
}
