package tenhou

import (
	"slices"
	"strconv"
	"strings"
	"testing"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
	"github.com/MahjongRepository/ronin/backend/game/internal/replay"
)

func defaultActionGame(t *testing.T, seed engine.Seed, ruleset play.Ruleset) []replay.Step {
	t.Helper()
	g, events, err := engine.NewGame(engine.Setup{Ruleset: ruleset, Walls: play.Seeded{Seed: seed}})
	if err != nil {
		t.Fatalf("NewGame error = %v", err)
	}

	steps := []replay.Step{{Events: events, Game: g}}
	for {
		var refusal play.Option[play.Refusal]
		switch awaiting := g.Awaiting().(type) {
		case play.AwaitingGameOver:
			return steps
		case play.AwaitingRoundOver:
			g, events, refusal = g.DealNextRound()
		case play.AwaitingDealt:
			g, events, refusal = g.Begin()
		case play.AwaitingTurn:
			g, events, refusal = actDefault(t, g, awaiting.Seat)
		case play.AwaitingCall:
			g, events, refusal = actDefault(t, g, awaiting.Seats[0])
		}

		if refusal.OK {
			t.Fatalf("the engine refused: %+v", refusal.Value)
		}

		steps = append(steps, replay.Step{Events: events, Game: g})
	}
}

func actDefault(t *testing.T, g engine.Game, s tile.Seat) (engine.Game, []play.Emitted, play.Option[play.Refusal]) {
	t.Helper()
	action, ok := g.DefaultAction(s)
	if !ok {
		t.Fatalf("seat %d has no default action", s.Index())
	}

	return g.Act(s, action)
}

func TestConvert_WhenTheFirstDealerIsNotSeat0_ShouldSeatThePlayersFromItAndCountRoundsFrom0(t *testing.T) {
	seed := engine.Seed{0x5a, 17}
	firstDealer, _, _ := engine.FirstDealer(seed, play.RulesetRonin4P)
	if firstDealer.Index() != 1 {
		t.Fatalf("seed's first dealer = %d, want 1", firstDealer.Index())
	}

	content := recordedReplay(t, seed, defaultActionGame(t, seed, play.RulesetRonin4P))
	xml := converted(t, content)
	if got := tags(xml, unTags); !slices.Equal(got, []string{`<UN n0="P1" n1="P2" n2="P3" n3="P0"`}) {
		t.Errorf("UN = %q, want the players from the first dealer", got)
	}

	var want [][]string
	for round := range 12 {
		counter := strconv.Itoa(round)
		want = append(want, []string{counter, counter, strconv.Itoa(round % tile.MaxSeats)})
	}

	var got [][]string
	for _, init := range initRounds.FindAllStringSubmatch(xml, -1) {
		got = append(got, init[1:])
	}
	if !slices.EqualFunc(got, want, slices.Equal) {
		t.Errorf("INIT round counters, honba and dealers = %q, want %q", got, want)
	}

	if got := tags(xml, gameStartTags); len(got) != 1 || !strings.HasPrefix(got[0], `<TAIKYOKU oya="0"/>`) {
		t.Errorf("game start = %q, want seat 0 to deal and draw first", got)
	}

	owari := `<RYUUKYOKU ba="11,0" sc="250,0,250,0,250,0,250,0" owari="250,35.0,250,5.0,250,-15.0,250,-25.0" /></mjloggm>`
	if !strings.HasSuffix(xml, owari) {
		t.Errorf("log ends %q, want %q", xml[max(0, len(xml)-len(owari)):], owari)
	}

	log := convertedJSON(t, content)
	assertJSON(t, "name", log.Name, `["P1","P2","P3","P0"]`)
	assertJSON(t, "sc", log.Scores, `[25000,35,25000,5,25000,-15,25000,-25]`)
	assertJSON(t, "rule", log.Rule, `{"disp":"般南喰赤","aka53":1,"aka52":1,"aka51":1}`)
	if len(log.Log) != 12 {
		t.Fatalf("%d kyokus, want 12", len(log.Log))
	}

	sawTsumogiri := false
	for round, kyoku := range log.Log {
		if len(kyoku) != 17 {
			t.Fatalf("kyoku %d has %d slots, want 17", round, len(kyoku))
		}

		assertJSON(t, "kyoku header", kyoku[0], "["+strconv.Itoa(round)+","+strconv.Itoa(round)+",0]")
		assertJSON(t, "start scores", kyoku[1], `[25000,25000,25000,25000]`)
		for s := range tile.MaxSeats {
			if discards, ok := discardRow(kyoku, s).([]any); ok && slices.Contains(discards, any(60.0)) {
				sawTsumogiri = true
			}
		}
	}

	if !sawTsumogiri {
		t.Error("no discard row holds a tsumogiri 60")
	}

	assertJSON(t, "final result", log.Log[11][resultSlot], `["全員不聴"]`)
}

func TestConvert_WhenTheGameIsATonpusen_ShouldNameItsLengthInBothLogs(t *testing.T) {
	seed := engine.Seed{0x5a, 17}
	content := recordedReplay(t, seed, defaultActionGame(t, seed, play.RulesetRonin4PTonpusen))
	if xml := converted(t, content); !strings.Contains(xml, `<GO type="1" lobby="0"/>`) {
		t.Errorf("log = %.400q, want an east-only GO type", xml)
	}

	log := convertedJSON(t, content)
	assertJSON(t, "rule", log.Rule, `{"disp":"般東喰赤","aka53":1,"aka52":1,"aka51":1}`)
	if len(log.Log) != 8 {
		t.Errorf("%d kyokus, want East and a South nobody ends", len(log.Log))
	}
}
