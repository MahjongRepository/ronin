package game_test

import (
	"slices"
	"testing"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine/internal/game"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/internal/testkit"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
)

func north(t *testing.T, copyIndex int) tile.TileID {
	t.Helper()
	return tileOf(t, copyIndex, "4z")
}

func sanmaJunkWithNorth(t *testing.T, first int) []tile.TileID {
	t.Helper()
	return append(copies(t, first, "19m13579p2468s2z"), north(t, first))
}

func untouchedDora(t *testing.T) play.Option[tile.TileID] {
	t.Helper()
	return play.Some(tileOf(t, 3, "6z"))
}

func nukiOffers(g game.Game, s tile.Seat) []play.Action {
	return slices.DeleteFunc(g.LegalActions(s), func(a play.Action) bool { return a.Kind() != play.ActionNuki })
}

func publicSeat(g game.Game, s tile.Seat) play.PublicSeat {
	return g.SeatView(s).Record.Players[s.Index()]
}

func TestNuki_WhenBothOpponentsRonWithinARiichisIppatsu_ShouldPayThemWithIppatsuAndWithoutChankan(t *testing.T) {
	riichi, declarer, chanta := seat(t, 0), seat(t, 1), seat(t, 2)
	w := testkit.StartWall{
		Hands: [tile.MaxSeats][]tile.TileID{
			append(copies(t, 0, "234678p234678s"), north(t, 0)),
			append(copies(t, 2, "19m13579p2468s2z"), north(t, 3)),
			slices.Concat(copies(t, 1, "123789p123s"), copies(t, 0, "99s"), copies(t, 1, "44z")),
		},
		Draws: copies(t, 0, "33z"),
		Dora:  untouchedDora(t),
	}
	g, _ := script(t, sanmaBegun(t, w, noStart()), act(riichi, play.RiichiAction(w.Draws[0])))
	g, declared := script(t, g, act(declarer, play.NukiAction(north(t, 3))))
	assertEqual(t, "events of the nuki", testkit.EventKinds(declared), []string{"nuki_declared"})
	assertEqual(t, "awaiting", g.Awaiting(), awaitingCall(riichi, chanta))

	g, events := script(t, g, act(riichi, play.RonAction()), act(chanta, play.RonAction()))
	ron, _ := roundResult(t, events).(play.Ron)
	assertEqual(t, "discarder", ron.Discarder, declarer)
	if len(ron.Wins) != 2 {
		t.Fatalf("wins = %+v, want two", ron.Wins)
	}

	assertEqual(t, "events of the ron", testkit.EventKinds(events), []string{"round_ended"})
	assertEqual(t, "chanta yaku", ron.Wins[0].Yaku, []play.YakuID{play.YakuChantai})
	assertEqual(t, "riichi yaku", ron.Wins[1].Yaku, []play.YakuID{play.YakuIppatsu, play.YakuDaburuRiichi})
	assertEqual(t, "declarer's Norths", publicSeat(g, declarer).Norths, []tile.TileID{north(t, 3)})
	assertOwnership(t, g)
}

func TestNuki_WhenAnOpponentsOnlyYakuWouldBeChankan_ShouldOfferNoRonAndLeaveItFuriten(t *testing.T) {
	declarer, waiting := seat(t, 0), seat(t, 1)
	w := testkit.StartWall{Hands: [tile.MaxSeats][]tile.TileID{
		sanmaJunkWithNorth(t, 1), append(copies(t, 0, "234678p234678s"), north(t, 0)), sanmaJunk(t, 2),
	}}
	g, events := script(t, sanmaBegun(t, w, noStart()), act(declarer, play.NukiAction(north(t, 1))))
	assertEqual(t, "awaiting", g.Awaiting(), awaitingTurn(declarer))
	assertEqual(t, "furiten", testkit.FuritenChanges(events), []play.FuritenChanged{{Seat: waiting, Furiten: true}})
}

func chantaWaitingOnNorthAndHaku(t *testing.T) []tile.TileID {
	t.Helper()
	return copies(t, 0, "123789p123s4455z")
}

func canRon(g game.Game, s tile.Seat) bool {
	return slices.Contains(g.LegalActions(s), play.RonAction())
}

func passAnyCall(t *testing.T, g game.Game, s tile.Seat) game.Game {
	t.Helper()
	if slices.Contains(g.LegalActions(s), play.PassAction()) {
		g, _ = script(t, g, act(s, play.PassAction()))
	}

	return g
}

func TestNuki_WhenARonOnItIsPassed_ShouldLeaveTheSeatFuritenUntilItsDiscardOrForGoodInRiichi(t *testing.T) {
	declarer, waiting := seat(t, 0), seat(t, 1)
	honours, haku := copies(t, 0, "333667z"), copies(t, 2, "55z")
	for _, tc := range []struct {
		name            string
		waitingDiscard  play.Action
		replacement     tile.TileID
		ronAfterDiscard bool
	}{
		{name: "not in riichi", waitingDiscard: play.DiscardAction(honours[1]), replacement: haku[0], ronAfterDiscard: true},
		{name: "in riichi", waitingDiscard: play.RiichiAction(honours[1]), replacement: tileOf(t, 1, "7z"), ronAfterDiscard: false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			w := testkit.StartWall{
				Hands: [tile.MaxSeats][]tile.TileID{
					sanmaJunkWithNorth(t, 2), chantaWaitingOnNorthAndHaku(t), sanmaJunk(t, 1),
				},
				Draws:   append(slices.Clone(honours), haku[1]),
				Rinshan: []tile.TileID{tc.replacement},
				Dora:    untouchedDora(t),
			}
			g, _ := discardDrawn(t, sanmaBegun(t, w, noStart()), 1)
			g, _ = script(t, g, act(waiting, tc.waitingDiscard))
			g, _ = discardDrawn(t, g, 1)
			g, _ = script(t, g, act(declarer, play.NukiAction(north(t, 2))))
			assertEqual(t, "ron on the North", canRon(g, waiting), true)

			g, passed := script(t, g, act(waiting, play.PassAction()))
			assertEqual(t, "furiten", testkit.FuritenChanges(passed), []play.FuritenChanged{{Seat: waiting, Furiten: true}})
			g, _ = discardDrawn(t, g, 1)
			assertEqual(t, "ron before its discard", canRon(g, waiting), false)

			g, _ = discardDrawn(t, passAnyCall(t, g, waiting), 3)
			assertEqual(t, "ron after its discard", canRon(g, waiting), tc.ronAfterDiscard)
		})
	}
}

func TestNuki_WhenInRiichiTheDrawnWinningNorthIsSetAside_ShouldNotMakeTheSeatFuriten(t *testing.T) {
	waiting, declarer := seat(t, 0), seat(t, 1)
	w := testkit.StartWall{
		Hands: [tile.MaxSeats][]tile.TileID{
			chantaWaitingOnNorthAndHaku(t), sanmaJunkWithNorth(t, 3), sanmaJunk(t, 1),
		},
		Draws: append(copies(t, 0, "333z"), north(t, 2)),
		Dora:  untouchedDora(t),
	}
	g, _ := script(t, sanmaBegun(t, w, noStart()), act(waiting, play.RiichiAction(w.Draws[0])))
	g, _ = discardDrawn(t, g, 2)
	assertEqual(t, "tsumo on the North", slices.Contains(g.LegalActions(waiting), play.TsumoAction()), true)

	g, aside := script(t, g, act(waiting, play.NukiAction(north(t, 2))))
	g, discarded := discardDrawn(t, g, 1)
	assertEqual(t, "furiten", testkit.FuritenChanges(append(aside, discarded...)), nil)

	g, _ = script(t, g, act(declarer, play.NukiAction(north(t, 3))))
	assertEqual(t, "ron on the next North", canRon(g, waiting), true)
}

func TestNuki_WhenItMovesTheDeclarersWait_ShouldTellItsNewFuritenWhetherOrNotTheNorthCanBeWon(t *testing.T) {
	declarer, opponent := seat(t, 0), seat(t, 1)
	waitingOnNorth, noten := copies(t, 1, "123789p123789s4z"), sanmaJunk(t, 1)
	for _, tc := range []struct {
		name         string
		firstDiscard string
		opponentHand []tile.TileID
		winnable     bool
		furiten      bool
	}{
		{"off a wait it discarded", "4z", noten, false, false},
		{"off a wait it discarded, winnable", "4z", waitingOnNorth, true, false},
		{"to a wait it discarded", "5z", noten, false, true},
		{"to a wait it discarded, winnable", "5z", waitingOnNorth, true, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			w := testkit.StartWall{
				Hands: [tile.MaxSeats][]tile.TileID{
					append(copies(t, 0, "234678p234678s"), north(t, 0)), tc.opponentHand, sanmaJunk(t, 2),
				},
				Draws: slices.Concat(copies(t, 2, tc.firstDiscard), copies(t, 0, "33z"), copies(t, 3, "5z")),
				Dora:  untouchedDora(t),
			}
			g, _ := discardDrawn(t, sanmaBegun(t, w, noStart()), 1)
			g, _ = discardDrawn(t, passAnyCall(t, g, opponent), 2)

			g, events := script(t, g, act(declarer, play.NukiAction(north(t, 0))))
			assertEqual(t, "winnable", canRon(g, opponent), tc.winnable)
			assertEqual(t, "furiten", testkit.FuritenChanges(events), []play.FuritenChanged{{Seat: declarer, Furiten: tc.furiten}})

			_, drawn := discardDrawn(t, passAnyCall(t, g, opponent), 1)
			assertEqual(t, "furiten after the replacement's discard", testkit.FuritenChanges(drawn), nil)
		})
	}
}

func TestNuki_WhenTheReplacementCompletesTheHand_ShouldScoreRinshanWithoutIppatsuOrAFirstTurnYakuman(t *testing.T) {
	winner := seat(t, 0)
	wall := func(drawn ...tile.TileID) testkit.StartWall {
		return testkit.StartWall{
			Hands:   [tile.MaxSeats][]tile.TileID{copies(t, 0, "234678p234678s5z"), sanmaJunk(t, 1), sanmaJunk(t, 2)},
			Draws:   drawn,
			Rinshan: copies(t, 1, "5z"),
			Dora:    untouchedDora(t),
		}
	}
	riichiGame := sanmaBegun(t, wall(append(copies(t, 0, "333z"), north(t, 0))...), noStart())
	riichiGame, _ = script(t, riichiGame, act(winner, play.RiichiAction(tileOf(t, 0, "3z"))))
	riichiGame, _ = discardDrawn(t, riichiGame, 2)

	for _, tc := range []struct {
		name string
		game game.Game
		yaku []play.YakuID
	}{
		{"in the ippatsu turn", riichiGame, []play.YakuID{play.YakuTsumo, play.YakuRinshan, play.YakuDaburuRiichi}},
		{"on the dealer's first turn", sanmaBegun(t, wall(north(t, 0)), noStart()), []play.YakuID{play.YakuTsumo, play.YakuRinshan}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			_, events := script(t, tc.game, act(winner, play.NukiAction(north(t, 0))), act(winner, play.TsumoAction()))
			win := firstWin(t, events)
			assertEqual(t, "yaku", win.Yaku, tc.yaku)
			assertEqual(t, "North dora", win.Dora.NorthDora, 1)
		})
	}
}

func TestNuki_WhenAnOpenKanDoraWaits_ShouldTurnItAfterTheRonWindowAndBeforeTheReplacementDraw(t *testing.T) {
	declarer, waiting := seat(t, 1), seat(t, 2)
	w := testkit.StartWall{
		Hands: [tile.MaxSeats][]tile.TileID{
			sanmaJunk(t, 3),
			slices.Concat(copies(t, 0, "555z"), copies(t, 2, "13579p2468s"), []tile.TileID{north(t, 3)}),
			slices.Concat(copies(t, 1, "123789p123s"), copies(t, 0, "99s"), copies(t, 1, "44z")),
		},
		Draws: copies(t, 3, "5z"),
		Dora:  untouchedDora(t),
	}
	g, _ := discardDrawn(t, sanmaBegun(t, w, noStart()), 1)
	g, declared := script(t, g, act(declarer, play.KanAction(play.KanOpen, w.Draws[0])),
		act(declarer, play.NukiAction(north(t, 3))))
	assertEqual(t, "awaiting", g.Awaiting(), awaitingCall(waiting))
	assertEqual(t, "dora turned before the window passes", testkit.DoraReveals(declared), nil)

	_, passed := script(t, g, act(waiting, play.PassAction()))
	assertEqual(t, "events of the pass", testkit.EventKinds(passed),
		[]string{"dora_revealed", "drew", "drew", "drew", "furiten_changed"})

	_, robbed := script(t, g, act(waiting, play.RonAction()))
	assertEqual(t, "events of the ron", testkit.EventKinds(robbed), []string{"round_ended"})
}

func closedKansThenNuki(t *testing.T, g game.Game, s tile.Seat, quads ...string) (game.Game, []play.Emitted) {
	t.Helper()
	for _, quad := range quads {
		g, _ = script(t, g, act(s, play.KanAction(play.KanClosed, tileOf(t, 0, quad))))
	}

	return script(t, g, act(s, nukiOffers(g, s)[0]))
}

func TestNuki_WhenTwoSeatsMadeFourKans_ShouldEndTheRoundOnAPassOrARonWithoutAReplacementDraw(t *testing.T) {
	declarer, waiting := seat(t, 1), seat(t, 2)
	w := testkit.StartWall{
		Hands: [tile.MaxSeats][]tile.TileID{
			copies(t, 0, "33335555z13579s"),
			slices.Concat(copies(t, 0, "66667777z2468p"), []tile.TileID{north(t, 0)}),
			slices.Concat(copies(t, 1, "123789p123s"), copies(t, 1, "99s"), copies(t, 1, "44z")),
		},
		Rinshan: copies(t, 0, "1111m"),
	}
	g := sanmaBegun(t, w, noStart())
	for _, quad := range []string{"3z", "5z"} {
		g, _ = script(t, g, act(seat(t, 0), play.KanAction(play.KanClosed, tileOf(t, 0, quad))))
	}

	g, _ = discardDrawn(t, g, 1)
	g, declared := closedKansThenNuki(t, g, declarer, "6z", "7z")
	assertEqual(t, "events of the nuki", testkit.EventKinds(declared), []string{"nuki_declared"})
	assertEqual(t, "awaiting", g.Awaiting(), awaitingCall(waiting))

	_, passed := script(t, g, act(waiting, play.PassAction()))
	assertEqual(t, "events of the pass", testkit.EventKinds(passed), []string{"round_ended"})
	assertEqual(t, "result of the pass", roundResult(t, passed), play.RoundResult(play.Abortive{Kind: play.FourKans{}}))

	_, robbed := script(t, g, act(waiting, play.RonAction()))
	assertEqual(t, "events of the ron", testkit.EventKinds(robbed), []string{"round_ended"})
	win := firstWin(t, robbed)
	assertEqual(t, "winner", win.Winner, waiting)
	assertEqual(t, "payer", win.Loser, play.Some(declarer))
}

func TestNuki_WhenOneSeatMadeFourKans_ShouldPlayOnWithAReplacementDraw(t *testing.T) {
	dealer := seat(t, 0)
	w := testkit.StartWall{
		Hands:   [tile.MaxSeats][]tile.TileID{copies(t, 0, "333355556666z7z"), sanmaJunk(t, 1), sanmaJunk(t, 2)},
		Draws:   copies(t, 1, "7z"),
		Rinshan: append(copies(t, 2, "77z"), north(t, 0)),
	}
	g, events := closedKansThenNuki(t, sanmaBegun(t, w, noStart()), dealer, "3z", "5z", "6z", "7z")
	assertEqual(t, "events", testkit.EventKinds(events), []string{"nuki_declared", "drew", "drew", "drew"})
	assertEqual(t, "awaiting", g.Awaiting(), awaitingTurn(dealer))
	assertOwnership(t, g)
}

func TestNuki_WhenInRiichi_ShouldOfferOnlyTheNorthJustDrawn(t *testing.T) {
	dealer, drawnNorth := seat(t, 0), north(t, 2)
	w := testkit.StartWall{
		Hands: [tile.MaxSeats][]tile.TileID{copies(t, 0, "234678p23467s44z"), sanmaJunk(t, 1), sanmaJunk(t, 2)},
		Draws: slices.Concat(copies(t, 0, "333z"), copies(t, 0, "5p"), copies(t, 3, "3z"), copies(t, 0, "6z"), []tile.TileID{drawnNorth}),
	}
	last := func(n int) int { return n - 1 }
	held := play.NukiAction(north(t, 0))

	beforeRiichi := sanmaBegun(t, w, noStart())
	assertEqual(t, "offers before the riichi", nukiOffers(beforeRiichi, dealer), []play.Action{held, play.NukiAction(north(t, 1))})
	assertEqual(t, "disguised before the riichi", beforeRiichi.Disguised(dealer, held, last), play.NukiAction(north(t, 1)))

	afterFivePin := func() game.Game {
		g, _ := script(t, sanmaBegun(t, w, noStart()), act(dealer, play.RiichiAction(w.Draws[0])))
		g, _ = discardDrawn(t, g, 2)
		return g
	}
	assertRefused(t, afterFivePin, dealer, held, refusal(play.RefusalNotOffered, play.CodeNotOffered))

	g, _ := discardDrawn(t, afterFivePin(), 3)
	assertEqual(t, "offers on the drawn North", nukiOffers(g, dealer), []play.Action{play.NukiAction(drawnNorth)})
	assertEqual(t, "disguised held North", g.Disguised(dealer, held, last), held)
}

func TestNuki_WhenOneLiveTileIsLeft_ShouldDrawItAsTheLastReplacementAndOfferNoOther(t *testing.T) {
	w := testkit.StartWall{Hands: [tile.MaxSeats][]tile.TileID{
		sanmaJunkWithNorth(t, 0), sanmaJunkWithNorth(t, 1),
		slices.Concat(copies(t, 2, "19m13579p2468s"), copies(t, 2, "44z")),
	}}
	g := playDefaultsWhileLiveTilesExceed(t, sanmaBegun(t, w, noStart()), 1)
	turn := turnSeat(t, g)
	assertEqual(t, "turn", turn, seat(t, 2))

	g, _ = script(t, g, act(turn, play.NukiAction(north(t, 2))))
	assertEqual(t, "live tiles", g.LiveTiles(), 0)
	assertEqual(t, "offers", nukiOffers(g, turn), nil)
}

func TestNuki_WhenSetAsideInTheFirstGoAround_ShouldLeaveTheOthersNoDoubleRiichiAndNoKyuushu(t *testing.T) {
	nineKinds := copies(t, 0, "19m19p19s1235z246s")
	draws := copies(t, 1, "676z")
	w := testkit.StartWall{
		Hands:   [tile.MaxSeats][]tile.TileID{sanmaJunkWithNorth(t, 2), sanmaTenpai(t, 1), nineKinds},
		Draws:   draws,
		Rinshan: copies(t, 3, "7z"),
	}
	g := sanmaBegun(t, w, noStart())
	g, _ = script(t, g, act(seat(t, 0), play.NukiAction(north(t, 2))))
	g, _ = discardDrawn(t, g, 1)
	g, _ = script(t, g, act(seat(t, 1), play.RiichiAction(draws[1])))
	assertEqual(t, "riichi", publicSeat(g, seat(t, 1)).Riichi, play.Some(play.Riichi{Ippatsu: true}))
	assertEqual(t, "turn", turnSeat(t, g), seat(t, 2))
	if containsAction(g.LegalActions(seat(t, 2)), play.KyuushuAction()) {
		t.Error("kyuushu is offered after a nuki")
	}
}
