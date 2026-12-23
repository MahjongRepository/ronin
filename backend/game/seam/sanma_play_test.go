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
	draws, kans, norths                      int
	exhaustedAfterKans, exhaustedAfterNorths int
}

func (c *sanmaDrawCounter) record(emitted play.Emitted) error {
	if _, started := emitted.Event.(play.RoundStarted); started {
		c.draws, c.kans, c.norths = 0, 0, 0
	}

	if _, drew := emitted.Event.(play.Drew); drew {
		c.draws++
	}

	if called, ok := emitted.Event.(play.Called); ok && called.Meld.Kind != play.MeldPon {
		c.kans++
	}

	if _, declared := emitted.Event.(play.NukiDeclared); declared {
		c.norths++
	}

	ended, ok := emitted.Event.(play.RoundEnded)
	if !ok {
		return nil
	}

	if _, exhausted := ended.Result.(play.ExhaustiveDraw); !exhausted {
		return nil
	}

	if c.kans > 0 {
		c.exhaustedAfterKans++
	}

	if c.norths > 0 {
		c.exhaustedAfterNorths++
	}

	if c.draws != drawsToASanmaExhaustiveEnd {
		return fmt.Errorf("the hand was exhausted after %d draws, want %d", c.draws, drawsToASanmaExhaustiveEnd)
	}

	return nil
}

func TestSanmaGames_WhenPlayedByAFixedPolicy_ShouldKeepEveryInvariantAndExhaustAHandInFiftyFiveDraws(t *testing.T) {
	rulesets := []struct {
		name    string
		ruleset play.Ruleset
	}{
		{name: "ronin", ruleset: play.RulesetRonin3P},
		{name: "rrc", ruleset: play.RulesetRRC3P},
	}
	counters := make([]sanmaDrawCounter, len(rulesets)*sanmaSelfPlayGames)
	t.Run("games", func(t *testing.T) {
		for i := range counters {
			played, number := rulesets[i/sanmaSelfPlayGames], uint64(i%sanmaSelfPlayGames)
			t.Run(played.name+"/"+strconv.FormatUint(number, 10), func(t *testing.T) {
				t.Parallel()
				seed := selfPlaySeed(number)
				g, initial := newGame(t, engine.Setup{Ruleset: played.ruleset, Walls: play.Seeded{Seed: seed}})
				var seated agents
				for s := range tile.ThreePlayer.Seats() {
					seated = append(seated, &shantenCaller{
						random: newRandomLegal(number*tile.MaxSeats + uint64(s.Index())),
						seen:   play.SeatRecord{Seat: s},
					})
				}

				standings, err := playGameChecked(&g, initial, seated, &counters[i], selfPlayMaxSteps)
				if err != nil {
					t.Fatalf("seed %v: %v", seed, err)
				}

				assertEqual(t, "final score total", scoreTotal(standings.Scores), sanmaTablePoints)
			})
		}
	})

	exhaustedAfterKans, exhaustedAfterNorths := 0, 0
	for _, c := range counters {
		exhaustedAfterKans += c.exhaustedAfterKans
		exhaustedAfterNorths += c.exhaustedAfterNorths
	}

	if exhaustedAfterKans == 0 || exhaustedAfterNorths == 0 {
		t.Errorf("%d hands were exhausted after a kan and %d after a nuki, want some of each", exhaustedAfterKans, exhaustedAfterNorths)
	}
}
