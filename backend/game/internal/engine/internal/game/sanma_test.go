package game_test

import (
	"slices"
	"testing"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine/internal/game"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/internal/rng"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/internal/testkit"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
)

func sanmaBegun(t *testing.T, w testkit.StartWall, start play.Option[play.StartPosition]) game.Game {
	t.Helper()
	return begunUnder(t, play.RulesetTenhou3P, w, start)
}

func sanmaJunk(t *testing.T, first int) []tile.TileID {
	t.Helper()
	return copies(t, first, "19m13579p2468s12z")
}

func sanmaEvenScores() [tile.MaxSeats]int {
	return [tile.MaxSeats]int{35000, 35000, 35000}
}

type sanmaHakuWin struct {
	winner        int
	ronDiscarder  play.Option[int]
	doraIndicator string
	start         play.StartPosition
}

func (c sanmaHakuWin) play(t *testing.T) (game.Game, []play.Emitted) {
	t.Helper()
	w := testkit.StartWall{Dora: play.Some(tileOf(t, 3, c.doraIndicator))}
	junkCopy := 1
	for s := range tile.ThreePlayer.Seats() {
		if s.Index() == c.winner {
			w.Hands[s.Index()] = copies(t, 0, "9m234678p234s555z")
			continue
		}

		w.Hands[s.Index()] = sanmaJunk(t, junkCopy)
		junkCopy++
	}

	drawer := c.winner
	if c.ronDiscarder.OK {
		drawer = c.ronDiscarder.Value
	}

	turnsBeforeWinTile := tile.ThreePlayer.SeatCount() + tile.ThreePlayer.Distance(seat(t, drawer), c.start.Dealer)
	w.Draws = slices.Concat(copies(t, 0, "444466z")[:turnsBeforeWinTile], copies(t, 3, "9m"))
	g, _ := discardDrawn(t, sanmaBegun(t, w, play.Some(c.start)), turnsBeforeWinTile)
	if !c.ronDiscarder.OK {
		return script(t, g, act(seat(t, c.winner), play.TsumoAction()))
	}

	g, _ = discardDrawn(t, g, 1)
	return script(t, g, act(seat(t, c.winner), play.RonAction()))
}

func TestSanmaWin_WhenWorthThreeHanFortyFuWithOneHonba_ShouldBePaidByThePlayersAtTheTable(t *testing.T) {
	const oneMoreDora, pairOfNineManDora = "6p", "1m"
	cases := []struct {
		name          string
		winner        int
		ronDiscarder  play.Option[int]
		doraIndicator string
		want          [tile.MaxSeats]int
	}{
		{name: "non-dealer tsumo", winner: 1, doraIndicator: oneMoreDora, want: [tile.MaxSeats]int{-2700, 4100, -1400}},
		{name: "dealer tsumo", winner: 0, doraIndicator: oneMoreDora, want: [tile.MaxSeats]int{5400, -2700, -2700}},
		{name: "non-dealer ron", winner: 1, ronDiscarder: play.Some(2), doraIndicator: pairOfNineManDora, want: [tile.MaxSeats]int{0, 5400, -5400}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			_, events := sanmaHakuWin{
				winner: tc.winner, ronDiscarder: tc.ronDiscarder, doraIndicator: tc.doraIndicator,
				start: testkit.EastStart(sanmaEvenScores(), 1, 0),
			}.play(t)

			win := firstWin(t, events)
			assertEqual(t, "value", win.Value, play.Value(play.Han{Han: 3, Fu: 40}))
			assertEqual(t, "score changes", win.ScoreChanges, tc.want)
		})
	}
}

func TestSanmaExhaustiveDraw_WhenOneOrTwoSeatsAreTenpai_ShouldMoveTwoThousandPoints(t *testing.T) {
	cases := []struct {
		name  string
		hands [tile.MaxSeats][]tile.TileID
		want  [tile.MaxSeats]int
	}{
		{
			name:  "one tenpai",
			hands: [tile.MaxSeats][]tile.TileID{sanmaTenpai(t, 0), sanmaJunk(t, 1), sanmaJunk(t, 2)},
			want:  [tile.MaxSeats]int{2000, -1000, -1000},
		},
		{
			name:  "two tenpai",
			hands: [tile.MaxSeats][]tile.TileID{sanmaTenpai(t, 0), sanmaTenpai(t, 1), sanmaJunk(t, 2)},
			want:  [tile.MaxSeats]int{1000, 1000, -2000},
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			draw := exhaustiveDraw(t, playOut(t, sanmaBegun(t, testkit.StartWall{Hands: tc.hands}, noStart())))
			assertEqual(t, "nagashi", nagashiSeats(draw), []tile.Seat{})
			assertEqual(t, "score changes", draw.ScoreChanges, tc.want)
		})
	}
}

func sanmaTenpai(t *testing.T, first int) []tile.TileID {
	t.Helper()
	return slices.Concat(copies(t, first, "123789p12789s"), copies(t, 2*first, "33z"))
}

func TestSanmaNagashiMangan_WhenTheDealerAndANonDealerQualify_ShouldNetBothPayments(t *testing.T) {
	w := testkit.StartWall{Hands: [tile.MaxSeats][]tile.TileID{
		copies(t, 0, "2345678p234568s"), copies(t, 1, "2345678p234568s"), copies(t, 2, "2345678p234568s"),
	}}
	var terminals, simples []tile.TileID
	for _, free := range w.UnplacedTiles(tile.ThreePlayer) {
		if free.Kind().IsTerminalOrHonor() {
			terminals = append(terminals, free)
		} else {
			simples = append(simples, free)
		}
	}

	for range 18 {
		w.Draws = append(w.Draws, terminals[0], terminals[1])
		terminals = terminals[2:]
		if len(simples) > 0 {
			w.Draws, simples = append(w.Draws, simples[0]), simples[1:]
		} else {
			w.Draws, terminals = append(w.Draws, terminals[0]), terminals[1:]
		}
	}

	draw := exhaustiveDraw(t, playOut(t, sanmaBegun(t, w, noStart())))
	assertEqual(t, "nagashi", nagashiSeats(draw), []tile.Seat{seat(t, 0), seat(t, 1)})
	assertEqual(t, "score changes", draw.ScoreChanges, [tile.MaxSeats]int{4000, 2000, -6000})
}

func TestSanmaPao_WhenANonDealerTsumosDaisangenWithOneHonba_ShouldChargeOnlyTheLiableSeatTheReducedTsumo(t *testing.T) {
	winner, liable := seat(t, 1), seat(t, 2)
	extras := copies(t, 0, "19m3z")
	w := testkit.StartWall{
		Hands: [tile.MaxSeats][]tile.TileID{
			sanmaJunk(t, 1), slices.Concat(copies(t, 0, "234p9s556677z"), extras), sanmaJunk(t, 2),
		},
		Draws: slices.Concat(copies(t, 0, "44z"), copies(t, 2, "567z"), copies(t, 2, "44z"), copies(t, 1, "9s")),
	}
	g, _ := discardDrawn(t, sanmaBegun(t, w, eastStart(sanmaEvenScores(), 1, 0)), 2)
	for _, extra := range extras {
		assertEqual(t, "turn", turnSeat(t, g), liable)
		g, _ = discardDrawn(t, g, 1)
		g, _ = script(t, g, act(winner, firstPon(t, g, winner)), act(winner, play.DiscardAction(extra)))
	}

	g, _ = discardDrawn(t, g, 2)
	_, events := script(t, g, act(winner, play.TsumoAction()))

	win := firstWin(t, events)
	assertDaisangenPao(t, win, play.Some(liable))
	assertEqual(t, "score changes", win.ScoreChanges, [tile.MaxSeats]int{0, 24200, -24200})
}

func offersRiichi(g game.Game, s tile.Seat) bool {
	return slices.ContainsFunc(g.LegalActions(s), func(a play.Action) bool { return a.Kind() == play.ActionRiichi })
}

func TestSanmaRiichi_WhenThreeLiveTilesAreLeft_ShouldBeOfferedForTheLastTime(t *testing.T) {
	w := testkit.StartWall{Hands: [tile.MaxSeats][]tile.TileID{sanmaTenpai(t, 0), sanmaTenpai(t, 1), sanmaJunk(t, 2)}}
	for _, tc := range []struct {
		liveTiles, turn int
		want            bool
	}{{liveTiles: 5, turn: 1, want: true}, {liveTiles: 3, turn: 0, want: true}, {liveTiles: 2, turn: 1, want: false}} {
		g := playDefaultsWhileLiveTilesExceed(t, sanmaBegun(t, w, noStart()), tc.liveTiles)
		assertEqual(t, "turn", turnSeat(t, g), seat(t, tc.turn))
		if got := offersRiichi(g, seat(t, tc.turn)); got != tc.want {
			t.Errorf("riichi offered with %d live tiles left = %t, want %t", tc.liveTiles, got, tc.want)
		}
	}
}

func TestSanmaDiscard_WhenTheNextSeatHoldsItsSequence_ShouldOfferNoChi(t *testing.T) {
	w := testkit.StartWall{
		Hands: [tile.MaxSeats][]tile.TileID{sanmaJunk(t, 1), sanmaJunk(t, 2), sanmaJunk(t, 3)},
		Draws: copies(t, 0, "2p"),
	}
	g, _ := discardDrawn(t, sanmaBegun(t, w, noStart()), 1)
	assertEqual(t, "awaiting", g.Awaiting(), awaitingTurn(seat(t, 1)))
}

func TestSanmaRiichi_WhenTheThirdSeatDeclares_ShouldReportItsFuritenDuringThePromptAndPlayOn(t *testing.T) {
	fourPin := tileOf(t, 3, "4p")
	w := testkit.StartWall{
		Hands: [tile.MaxSeats][]tile.TileID{
			copies(t, 0, "23678p234678s11z"),
			slices.Concat(copies(t, 1, "789p123789s"), copies(t, 0, "99m22z")),
			copies(t, 2, "23678p234678s33z"),
		},
		Draws: append(copies(t, 0, "44z"), fourPin),
	}
	draws := w.Draws

	g, _ := script(t, sanmaBegun(t, w, noStart()),
		act(seat(t, 0), play.RiichiAction(draws[0])), act(seat(t, 1), play.RiichiAction(draws[1])))
	g, declared := script(t, g, act(seat(t, 2), play.RiichiAction(fourPin)))
	assertEqual(t, "awaiting", g.Awaiting(), awaitingCall(seat(t, 0)))
	assertEqual(t, "furiten changes", testkit.FuritenChanges(declared), []play.FuritenChanged{{Seat: seat(t, 2), Furiten: true}})

	g, _ = script(t, g, act(seat(t, 0), play.PassAction()))
	assertEqual(t, "awaiting", g.Awaiting(), awaitingTurn(seat(t, 0)))
	assertEqual(t, "riichi sticks", g.RiichiSticks(), 3)
}

func assertGameEnds(t *testing.T, g game.Game, want play.GameEndCause) {
	t.Helper()
	assertEqual(t, "phase", g.Phase(), play.PhaseGameOver)
	assertEqual(t, "cause", g.Standings().Value.Cause, want)
}

func assertDealRepeats(t *testing.T, g game.Game) {
	t.Helper()
	assertEqual(t, "phase", g.Phase(), play.PhaseRoundOver)
}

func TestSanmaGameEnd_WhenTheDealerWinsWestOneInFirstPlaceAtTheTarget_ShouldEndTheGame(t *testing.T) {
	for _, tc := range []struct {
		start       [tile.MaxSeats]int
		dealerAfter int
	}{
		{start: [tile.MaxSeats]int{34800, 35100, 35100}, dealerAfter: 40000},
		{start: [tile.MaxSeats]int{35800, 34600, 34600}, dealerAfter: 41000},
	} {
		g, _ := sanmaHakuWin{winner: 0, doraIndicator: "6p", start: play.StartPosition{Scores: tc.start, Wind: tile.West}}.play(t)
		assertEqual(t, "dealer's score", g.Scores()[0], tc.dealerAfter)
		assertGameEnds(t, g, play.EndTargetReached)
	}
}

func TestSanmaGameEnd_WhenTheWestDealerWinsBehindAnOpponentAtTheTarget_ShouldPlayOn(t *testing.T) {
	g, _ := sanmaHakuWin{winner: 0, doraIndicator: "6p", start: play.StartPosition{
		Scores: [tile.MaxSeats]int{20000, 43600, 41400}, Wind: tile.West,
	}}.play(t)
	assertEqual(t, "opponent's score", g.Scores()[1], 41000)
	assertDealRepeats(t, g)
}

func TestSanmaGameEnd_WhenTheLeadingSouthThreeDealerDeclaresKyuushu_ShouldPlayOn(t *testing.T) {
	w := testkit.StartWall{
		Hands: [tile.MaxSeats][]tile.TileID{sanmaJunk(t, 1), sanmaJunk(t, 2), copies(t, 0, "19m19p19s1234z246s")},
		Draws: copies(t, 0, "8s"),
	}
	start := play.StartPosition{Scores: [tile.MaxSeats]int{30000, 30000, 45000}, Dealer: seat(t, 2), Wind: tile.South}
	g, _ := script(t, sanmaBegun(t, w, play.Some(start)), act(seat(t, 2), play.KyuushuAction()))
	assertDealRepeats(t, g)
}

func TestSanmaGameEnd_WhenWestThreePassesWithNobodyAtTheTarget_ShouldEndTheGame(t *testing.T) {
	g, _ := sanmaHakuWin{winner: 0, doraIndicator: "6p", start: play.StartPosition{
		Scores: sanmaEvenScores(), Dealer: seat(t, 2), Wind: tile.West,
	}}.play(t)
	assertEqual(t, "scores", g.Scores(), [tile.MaxSeats]int{38900, 33700, 32400})
	assertGameEnds(t, g, play.EndExtensionLimit)
}

func sanmaAfterNotenSouthThree(t *testing.T, scores [tile.MaxSeats]int, riichiSticks int) (g game.Game, firstDealer tile.Seat) {
	t.Helper()
	var seed rng.Seed
	for i := range seed {
		seed[i] = 0xcd
	}

	firstDealer, _, _ = rng.FirstDealer(seed, tile.ThreePlayer)
	assertEqual(t, "first dealer", firstDealer, seat(t, 1))
	start := play.StartPosition{
		Scores:       scores,
		RiichiSticks: riichiSticks,
		Dealer:       seat(t, 0),
		Wind:         tile.South,
		RoundNumber:  5,
	}
	g, _, err := game.New(play.RulesetTenhou3P, play.Seeded{Seed: seed}, play.Some(start))
	if err != nil {
		t.Fatalf("New error = %v", err)
	}

	g, _, _ = g.Begin()
	g, events := finishRoundByDefaults(t, g)
	assertEqual(t, "tenpai", exhaustiveDraw(t, events).Tenpai, nil)
	return g, firstDealer
}

func TestSanmaGame_WhenSouthThreePassesWithNobodyAtTheTarget_ShouldPlayWestOneFromTheFirstDealer(t *testing.T) {
	g, firstDealer := sanmaAfterNotenSouthThree(t, [tile.MaxSeats]int{34500, 30600, 39900}, 0)

	header := dealNextRound(t, g).Header()
	assertEqual(t, "position", [3]any{header.Wind, header.RoundInWind, header.Dealer}, [3]any{tile.West, 1, firstDealer})
}

func TestSanmaGame_WhenSouthThreeEndsWithTwoSeatsTied_ShouldRankThreeSeatsWithOkaUmaAndTheStick(t *testing.T) {
	g, firstDealer := sanmaAfterNotenSouthThree(t, [tile.MaxSeats]int{29500, 29500, 45000}, 1)

	standings := g.Standings().Value
	assertEqual(t, "standings", standings, play.Standings{
		Cause:      play.EndLength,
		Scores:     [tile.MaxSeats]int{29500, 29500, 46000},
		Placements: [tile.MaxSeats]int{3, 2, 1},
		Points:     [tile.MaxSeats]int{-305, -105, 410},
	})
	assertEqual(t, "ranked", standings.Ranked(firstDealer, tile.ThreePlayer), []tile.Seat{seat(t, 2), seat(t, 1), seat(t, 0)})
}
