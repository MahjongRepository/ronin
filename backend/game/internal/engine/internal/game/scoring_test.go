package game_test

import (
	"slices"
	"testing"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine/internal/game"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/internal/testkit"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
)

func souWithHighPin(t *testing.T, first int) []tile.TileID {
	t.Helper()
	return copies(t, first, "123456789s6789p")
}

func dealerIttsuTankiOnFivePin(t *testing.T) []tile.TileID {
	t.Helper()
	return copies(t, 0, "123456789m1235p")
}

func fivePinWinTile(t *testing.T) tile.TileID {
	t.Helper()
	return tileOf(t, 1, "5p")
}

func twoManDoraIndicator(t *testing.T) tile.TileID {
	t.Helper()
	return tileOf(t, 1, "1m")
}

func eastDoraIndicator(t *testing.T) tile.TileID {
	t.Helper()
	return tileOf(t, 0, "4z")
}

func soleRon(t *testing.T, events []play.Emitted) play.Ron {
	t.Helper()
	ron := ronResult(t, events)
	assertEqual(t, "head bumped", ron.HeadBumped, []tile.Seat(nil))
	return ron
}

func ittsuDealerHands(t *testing.T) [tile.MaxSeats][]tile.TileID {
	t.Helper()
	return [tile.MaxSeats][]tile.TileID{
		dealerIttsuTankiOnFivePin(t), souWithHighPin(t, 1), souWithHighPin(t, 2), souWithHighPin(t, 3),
	}
}

func dealerRiichiOnSecondDiscard(t *testing.T, afterTwoMoreGoArounds []tile.TileID) game.Game {
	t.Helper()
	draws := slices.Concat(copies(t, 0, "1111z"), copies(t, 0, "2222z"), afterTwoMoreGoArounds)
	g := goAroundGame(t, ittsuDealerHands(t), draws, eastStart(sticksPaidScores(1), 1, 1), twoManDoraIndicator(t))
	g, _ = script(t, g, act(seat(t, 0), play.RiichiAction(tileOf(t, 0, "1z"))))
	g, _ = discardDrawn(t, g, 7)
	return g
}

func TestTsumo_WhenARiichiDealerWinsWithHonbaAndSticks_ShouldChargeEachSeatEquallyAndClearTheSticks(t *testing.T) {
	g := dealerRiichiOnSecondDiscard(t, []tile.TileID{fivePinWinTile(t)})
	assertEqual(t, "scores before", g.Scores(), [tile.MaxSeats]int{23000, 25000, 25000, 25000})

	_, events := script(t, g, act(seat(t, 0), play.TsumoAction()))

	tsumo, ok := roundResult(t, events).(play.Tsumo)
	if !ok {
		t.Fatalf("result = %+v, want a tsumo", roundResult(t, events))
	}
	assertEqual(t, "limit", tsumo.Win.Limit, play.Some(play.LimitHaneman))
	assertEqual(t, "score changes", tsumo.Win.ScoreChanges, [tile.MaxSeats]int{20300, -6100, -6100, -6100})
	assertEqual(t, "hand", tsumo.Win.Hand, dealerIttsuTankiOnFivePin(t))
	assertEqual(t, "win tile", tsumo.Win.WinTile, fivePinWinTile(t))
	assertEqual(t, "ura indicators", tsumo.Win.UraIndicators, []tile.TileID{doraFreeUra(t)})
	ended, ok := events[len(events)-1].Event.(play.RoundEnded)
	if !ok {
		t.Fatalf("last event = %+v, want the round's end", events[len(events)-1].Event)
	}
	assertEqual(t, "scores", ended.Scores, [tile.MaxSeats]int{43300, 18900, 18900, 18900})
	assertEqual(t, "riichi sticks", ended.RiichiSticks, 0)
}

func threePinDiscardedBy(t *testing.T, loser tile.Seat) game.Game {
	t.Helper()
	manWithHonors := func(first int) []tile.TileID { return copies(t, first, "123456789m4567z") }
	var hands [tile.MaxSeats][]tile.TileID
	hands[0] = slices.Concat(copies(t, 0, "123456789s"), copies(t, 1, "12p"), copies(t, 2, "5p"), copies(t, 3, "5p"))
	hands[2] = copies(t, 0, "123456789m1255p")
	seats := slices.Collect(tile.FourPlayer.Seats())
	for _, other := range seats[1:] {
		switch {
		case other == loser:
			hands[other.Index()] = manWithHonors(1)
		case other != seat(t, 2):
			hands[other.Index()] = manWithHonors(2)
		}
	}

	threePin := tileOf(t, 0, "3p")
	w := testkit.StartWall{
		Hands: hands,
		Draws: slices.Concat(
			copies(t, 0, "123z"), copies(t, 1, "123z"), copies(t, 2, "123z"), copies(t, 3, "123z"),
			copies(t, 0, "888p")[:loser.Index()], []tile.TileID{threePin},
		),
		Dora: play.Some(eastDoraIndicator(t)),
		Ura:  []tile.TileID{doraFreeUra(t)},
	}
	g, _ := discardDrawn(t, begun(t, w, eastStart(sticksPaidScores(1), 2, 1)), 6)
	g, _ = script(t, g, act(seat(t, 2), play.RiichiAction(tileOf(t, 2, "1z"))))
	g, _ = discardDrawn(t, g, 5+loser.Index()+1)
	assertEqual(t, "awaiting", g.Awaiting(), awaitingCall(seat(t, 0), seat(t, 2)))
	return g
}

func assertSticksCleared(t *testing.T, events []play.Emitted) {
	t.Helper()
	ended, ok := events[len(events)-1].Event.(play.RoundEnded)
	if !ok {
		t.Fatalf("last event = %+v, want the round's end", events[len(events)-1].Event)
	}
	assertEqual(t, "riichi sticks", ended.RiichiSticks, 0)
}

func TestRon_WhenHonbaAndRiichiSticksAreOnTheTable_ShouldChargeTheDiscarderAndGiveTheSticksToTheWinner(t *testing.T) {
	g := threePinDiscardedBy(t, seat(t, 1))

	_, events := script(t, g, act(seat(t, 0), play.PassAction()), act(seat(t, 2), play.RonAction()))

	ron := soleRon(t, events)
	assertEqual(t, "discarder", ron.Discarder, seat(t, 1))
	if len(ron.Wins) != 1 {
		t.Fatalf("wins = %+v, want one", ron.Wins)
	}

	win := ron.Wins[0]
	assertEqual(t, "winner", win.Winner, seat(t, 2))
	assertEqual(t, "loser", win.Loser, play.Some(seat(t, 1)))
	assertEqual[play.Value](t, "value", win.Value, play.Han{Han: 5, Fu: 40})
	assertEqual(t, "limit", win.Limit, play.Some(play.LimitMangan))
	assertEqual(t, "score changes", win.ScoreChanges, [tile.MaxSeats]int{0, -8600, 10600, 0})
	assertEqual(t, "ura indicators", win.UraIndicators, []tile.TileID{doraFreeUra(t)})
	assertSticksCleared(t, events)
}

func TestDoubleRon_ShouldChargeTheDiscarderBothHandsAndGiveHonbaAndSticksToTheCloserWinner(t *testing.T) {
	for _, c := range []struct {
		name                   string
		loser, closer, farther tile.Seat
		scoreChanges           [tile.MaxSeats]int
	}{
		{
			name:         "seat 1 discards",
			loser:        seat(t, 1),
			closer:       seat(t, 2),
			farther:      seat(t, 0),
			scoreChanges: [tile.MaxSeats]int{7700, -16300, 10600, 0},
		},
		{
			name:         "seat 3 discards",
			loser:        seat(t, 3),
			closer:       seat(t, 0),
			farther:      seat(t, 2),
			scoreChanges: [tile.MaxSeats]int{10300, 0, 8000, -16300},
		},
	} {
		t.Run(c.name, func(t *testing.T) {
			g := threePinDiscardedBy(t, c.loser)

			_, events := script(t, g, act(seat(t, 0), play.RonAction()), act(seat(t, 2), play.RonAction()))

			ron := soleRon(t, events)
			assertEqual(t, "winners", winners(ron), []tile.Seat{c.closer, c.farther})
			for _, win := range ron.Wins {
				want := []tile.TileID(nil)
				if win.Winner == seat(t, 2) {
					want = []tile.TileID{doraFreeUra(t)}
				}
				assertEqual(t, "ura indicators", win.UraIndicators, want)
			}
			assertEqual(t, "score changes", ron.TotalScoreChanges(), c.scoreChanges)
			assertSticksCleared(t, events)
		})
	}
}

func pinWithHighTerminals(t *testing.T, first int) []tile.TileID {
	t.Helper()
	return copies(t, first, "123456789p9m9s56z")
}

func fuOf(t *testing.T, value play.Value) int {
	t.Helper()
	han, ok := value.(play.Han)
	if !ok {
		t.Fatalf("value = %v, want han and fu", value)
	}

	return han.Fu
}

func riichiRonFuWithAnEastPair(t *testing.T, wind tile.Wind) int {
	t.Helper()
	hand := slices.Concat(copies(t, 0, "111m4m"), copies(t, 1, "5m"), copies(t, 0, "6m789p23s11z"))
	w := testkit.StartWall{
		Hands: [tile.MaxSeats][]tile.TileID{
			hand, pinWithHighTerminals(t, 1), pinWithHighTerminals(t, 2), pinWithHighTerminals(t, 3),
		},
		Draws: []tile.TileID{tileOf(t, 0, "7z"), tileOf(t, 0, "4s")},
		Dora:  play.Some(tileOf(t, 0, "9s")),
		Ura:   []tile.TileID{doraFreeUra(t)},
	}
	start := testkit.EastStart([tile.MaxSeats]int{25000, 25000, 25000, 25000}, 0, 0)
	start.Wind = wind
	g, _ := script(t, begun(t, w, play.Some(start)), act(seat(t, 0), play.RiichiAction(tileOf(t, 0, "7z"))))
	g, _ = discardDrawn(t, g, 1)
	_, events := script(t, g, act(seat(t, 0), play.RonAction()))
	return fuOf(t, soleRon(t, events).Wins[0].Value)
}

func TestRonFu_WhenThePairIsADoubleRatherThanASingleWind_ShouldBeHigher(t *testing.T) {
	assertEqual(t, "double wind fu", riichiRonFuWithAnEastPair(t, tile.East), 50)
	assertEqual(t, "single wind fu", riichiRonFuWithAnEastPair(t, tile.South), 40)
}

func TestRon_WhenTheHandIsOpen_ShouldScoreItsYakuhaiMeld(t *testing.T) {
	extra := tileOf(t, 0, "7z")
	dealer := slices.Concat(copies(t, 1, "55z"), copies(t, 0, "234567m2355s"), []tile.TileID{extra})
	laterDraws := slices.Concat(copies(t, 0, "66z"), copies(t, 0, "4s"))
	g := dealerPonFromSeatThree(t, dealer, tileOf(t, 0, "5z"), extra, laterDraws, play.Some(twoManDoraIndicator(t)))
	g, _ = discardDrawn(t, g, 3)
	assertEqual(t, "awaiting", g.Awaiting(), awaitingCall(seat(t, 0)))
	if !containsAction(g.LegalActions(seat(t, 0)), play.RonAction()) {
		t.Fatal("ron is not offered")
	}

	_, events := script(t, g, act(seat(t, 0), play.RonAction()))

	win := soleRon(t, events).Wins[0]
	assertEqual(t, "yaku", win.Yaku, []play.YakuID{play.YakuHaku})
	assertEqual(t, "dora", win.Dora, play.DoraCount{Dora: 1, AkaDora: 2})
	assertEqual[play.Value](t, "value", win.Value, play.Han{Han: 4, Fu: 30})
	assertEqual(t, "score changes", win.ScoreChanges, [tile.MaxSeats]int{11600, 0, 0, -11600})
}

func TestRon_WhenAnOpenPinfuShapeWins_ShouldScore30Fu(t *testing.T) {
	extra, calledTwoMan := tileOf(t, 0, "7z"), tileOf(t, 0, "2m")
	threeFourMan := [2]tile.TileID{tileOf(t, 0, "3m"), tileOf(t, 0, "4m")}
	dealer := slices.Concat(threeFourMan[:], copies(t, 0, "567m234p23s"), copies(t, 1, "55m"), []tile.TileID{extra})
	laterDraws := slices.Concat(copies(t, 0, "66z"), copies(t, 0, "4s"))
	g, err := testkit.DealerCallFromSeatThree(dealer, calledTwoMan, play.ChiAction(threeFourMan), extra, laterDraws,
		play.Some(tileOf(t, 3, "9m")))
	if err != nil {
		t.Fatalf("DealerCallFromSeatThree error = %v", err)
	}

	g, _ = discardDrawn(t, g, 3)

	_, events := script(t, g, act(seat(t, 0), play.RonAction()))

	win := soleRon(t, events).Wins[0]
	assertEqual(t, "yaku", win.Yaku, []play.YakuID{play.YakuTanyao, play.YakuSanshoku})
	assertEqual(t, "fu", fuOf(t, win.Value), 30)
}
