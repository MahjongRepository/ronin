package game_test

import (
	"errors"
	"slices"
	"strings"
	"testing"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine/internal/game"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/internal/rng"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/internal/testkit"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/internal/wall"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
)

const maxGameSteps = 20000

func dealerTenpaiWall(t *testing.T, dealer tile.Seat) testkit.StartWall {
	t.Helper()
	var w testkit.StartWall
	junkCopy := 1
	for s := range tile.FourPlayer.Seats() {
		if s == dealer {
			w.Hands[s.Index()] = copies(t, 0, "123456789m1234p")
			continue
		}

		w.Hands[s.Index()] = junk(t, junkCopy)
		junkCopy++
	}

	return w
}

func startAt(t *testing.T, dealer int, wind tile.Wind, scores [tile.MaxSeats]int, riichiSticks int) play.Option[play.StartPosition] {
	t.Helper()
	return play.Some(play.StartPosition{Scores: scores, RiichiSticks: riichiSticks, Dealer: seat(t, dealer), Wind: wind})
}

func awaitedSeats(g game.Game) []tile.Seat {
	switch a := g.Awaiting().(type) {
	case play.AwaitingTurn:
		return []tile.Seat{a.Seat}
	case play.AwaitingCall:
		return a.Seats
	case play.AwaitingDealt, play.AwaitingRoundOver, play.AwaitingGameOver:
	}
	return nil
}

func isOver(g game.Game) bool {
	return g.Phase() != play.PhasePlaying
}

func finishRoundByDefaults(t *testing.T, g game.Game) (game.Game, []play.Emitted) {
	t.Helper()
	for range maxGameSteps {
		seats := awaitedSeats(g)
		if len(seats) == 0 {
			t.Fatal("the round is not in play")
		}

		for _, s := range seats {
			action, _ := g.DefaultAction(s)
			var events []play.Emitted
			g, events = script(t, g, act(s, action))
			if isOver(g) {
				return g, events
			}
		}
	}

	t.Fatal("the round does not end")
	return g, nil
}

func gameEnded(t *testing.T, events []play.Emitted) play.Standings {
	t.Helper()
	kinds := testkit.EventKinds(events)
	if len(kinds) < 2 || !slices.Equal(kinds[len(kinds)-2:], []string{"round_ended", "game_ended"}) {
		t.Fatalf("event kinds = %v, want them to end with round_ended, game_ended", kinds)
	}

	ended, _ := events[len(events)-1].Event.(play.GameEnded)
	return ended.Standings
}

func assertGameOver(t *testing.T, g game.Game, events []play.Emitted) play.Standings {
	t.Helper()
	standings := gameEnded(t, events)
	assertEqual(t, "phase", g.Phase(), play.PhaseGameOver)
	assertEqual(t, "awaiting", g.Awaiting(), play.Awaiting(play.AwaitingGameOver{}))
	assertEqual(t, "standings", g.Standings(), play.Some(standings))
	_, _, refused := g.DealNextRound()
	assertEqual(t, "deal refusal", refused, play.Some(refusal(play.RefusalNotAwaited, play.CodeWrongPhase)))
	return standings
}

func TestDealNextRound_ShouldDealTheNextFixedWallFromTheNewDealerAndAwaitItsFirstDraw(t *testing.T) {
	var hands [tile.MaxSeats][]tile.TileID
	for i := range hands {
		hands[i] = copies(t, i, "123456789m1234p")
	}

	dealerDraw := tileOf(t, 0, "9p")
	second := testkit.StartWall{Hands: hands, Draws: []tile.TileID{dealerDraw}}
	secondTiles := wallTiles(t, second, seat(t, 1))
	undealt, err := wall.FromTiles(secondTiles)
	if err != nil {
		t.Fatalf("FromTiles error = %v", err)
	}

	g, _ := newGame(t, fixed(wallTiles(t, notenWall(t), seat(t, 0)), secondTiles), noStart())
	g, _ = finishRoundByDefaults(t, g)
	assertEqual(t, "awaiting", g.Awaiting(), play.Awaiting(play.AwaitingRoundOver{}))

	g, events, refused := g.DealNextRound()
	assertEqual(t, "refusal", refused, play.Option[play.Refusal]{})
	assertEqual(t, "events", len(events), tile.MaxSeats)
	header := play.RoundHeader{
		RoundNumber: 1, Wind: tile.East, RoundInWind: 2, Dealer: seat(t, 1), Honba: 1,
		Dice: evenDice(),
	}
	for i, s := range slices.Collect(tile.FourPlayer.Seats()) {
		started, _ := events[i].Event.(play.RoundStarted)
		assertEqual(t, "dealt", [3]any{started.Seat, started.Header, started.Hand}, [3]any{s, header, hands[i]})
		assertEqual(t, "secret wall", started.SecretWall, undealt.Tiles())
	}
	assertEqual(t, "phase", g.Phase(), play.PhasePlaying)
	assertEqual(t, "header", g.Header(), header)
	assertEqual(t, "awaiting", g.Awaiting(), play.Awaiting(play.AwaitingDealt{}))
	for s := range tile.FourPlayer.Seats() {
		if _, awaited := g.Decision(s); awaited {
			t.Errorf("seat %d has a decision before the first draw", s.Index())
		}
	}

	dealt, answered, refused := g.Act(seat(t, 2), play.PassAction())
	assertEqual(t, "call answer refusal", refused, play.Some(refusal(play.RefusalNotAwaited, play.CodeWrongPhase)))
	assertEqual(t, "call answer events", answered, []play.Emitted(nil))
	assertSameGame(t, dealt, g)

	_, drew, refused := g.Begin()
	assertEqual(t, "begin refusal", refused, play.Option[play.Refusal]{})
	assertEqual[play.Event](t, "draw", drew[0].Event, play.Drew{Seat: seat(t, 1), Tile: dealerDraw})
}

func TestBegin_WhenTheGameDoesNotAwaitTheDeal_ShouldRefuseItAsNotAwaited(t *testing.T) {
	g := begun(t, stagedWall(t), noStart())

	next, events, refused := g.Begin()
	assertEqual(t, "refusal", refused, play.Some(refusal(play.RefusalNotAwaited, play.CodeWrongPhase)))
	assertEqual(t, "events", events, []play.Emitted(nil))
	assertSameGame(t, next, g)
}

func TestNew_WhenALaterFixedWallRepeatsATile_ShouldRefuseTheSetup(t *testing.T) {
	valid := wallTiles(t, notenWall(t), seat(t, 0))
	repeating := valid
	repeating[1] = repeating[0]

	_, _, err := game.New(play.RulesetTenhou4P, fixed(valid, repeating), noStart())
	if want := (game.InvalidWallError{Err: wall.DuplicateTileError{Tile: repeating[0]}}); !errors.Is(err, want) {
		t.Errorf("error = %v, want %v", err, want)
	}
}

func TestDealNextRound_WhenTheLastFixedWallWasDealt_ShouldEndTheGame(t *testing.T) {
	g, _ := finishRoundByDefaults(t, begun(t, notenWall(t), noStart()))

	g, events, _ := g.DealNextRound()
	assertEqual(t, "kinds", testkit.EventKinds(events), []string{"game_ended"})
	ended, _ := events[0].Event.(play.GameEnded)
	assertEqual(t, "standings", ended.Standings, play.Standings{
		Cause:      play.EndFixedWallsDealt,
		Scores:     [tile.MaxSeats]int{25000, 25000, 25000, 25000},
		Placements: [tile.MaxSeats]int{1, 2, 3, 4},
		Points:     [tile.MaxSeats]int{350, 50, -150, -250},
	})
	assertEqual(t, "phase", g.Phase(), play.PhaseGameOver)
	assertEqual(t, "awaiting", g.Awaiting(), play.Awaiting(play.AwaitingGameOver{}))
	assertEqual(t, "game standings", g.Standings(), play.Some(ended.Standings))
	_, _, refused := g.DealNextRound()
	assertEqual(t, "refusal", refused, play.Some(refusal(play.RefusalNotAwaited, play.CodeWrongPhase)))
}

func TestFinishRound_WhenAScoreFallsBelowZero_ShouldEndTheGameByTobiRightAfterTheRound(t *testing.T) {
	start := startAt(t, 0, tile.East, [tile.MaxSeats]int{49500, 25000, 25000, 500}, 0)

	g, events := finishRoundByDefaults(t, begun(t, dealerTenpaiWall(t, seat(t, 0)), start))

	standings := assertGameOver(t, g, events)
	assertEqual(t, "standings", standings, play.Standings{
		Cause:      play.EndTobi,
		Scores:     [tile.MaxSeats]int{52500, 24000, 24000, -500},
		Placements: [tile.MaxSeats]int{1, 2, 3, 4},
		Points:     [tile.MaxSeats]int{625, 40, -160, -505},
	})
	assertEqual(t, "scores", g.Scores(), standings.Scores)
}

func TestDealNextRound_WhenEastFourEndsWithASeatAtTheThreshold_ShouldPlaySouthOne(t *testing.T) {
	start := startAt(t, 3, tile.East, [tile.MaxSeats]int{35000, 21700, 21700, 21600}, 0)
	source := fixed(wallTiles(t, notenWall(t), seat(t, 3)), wallTiles(t, notenWall(t), seat(t, 0)))
	g, _ := newGame(t, source, start)
	g, _ = finishRoundByDefaults(t, g)

	g, _, _ = g.DealNextRound()
	header := g.Header()
	assertEqual(t, "position", [4]any{header.Wind, header.RoundInWind, header.Dealer, header.Honba},
		[4]any{tile.South, 1, seat(t, 0), 1})
}

func TestFinishRound_WhenTheSouthFourDealerIsTenpaiFirstAtTheTarget_ShouldStopAndTakeTheSticksLeft(t *testing.T) {
	start := startAt(t, 3, tile.South, [tile.MaxSeats]int{24000, 23000, 23000, 28000}, 2)

	g, events := finishRoundByDefaults(t, begun(t, dealerTenpaiWall(t, seat(t, 3)), start))

	roundEnded, _ := events[len(events)-2].Event.(play.RoundEnded)
	assertEqual(t, "round end", [2]any{roundEnded.Scores, roundEnded.RiichiSticks},
		[2]any{[tile.MaxSeats]int{23000, 22000, 22000, 31000}, 2})
	standings := assertGameOver(t, g, events)
	assertEqual(t, "cause", standings.Cause, play.EndLength)
	assertEqual(t, "scores", standings.Scores, [tile.MaxSeats]int{23000, 22000, 22000, 33000})
	assertEqual(t, "placements", standings.Placements, [tile.MaxSeats]int{2, 3, 4, 1})
	assertEqual(t, "sticks", g.RiichiSticks(), 0)
}

func seededBy(t *testing.T, pair string) play.WallSource {
	t.Helper()
	seed, err := rng.ParseSeed(strings.Repeat(pair, rng.SeedBytes))
	if err != nil {
		t.Fatalf("ParseSeed error = %v", err)
	}

	return play.Seeded{Seed: seed}
}
