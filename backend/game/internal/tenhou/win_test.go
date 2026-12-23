package tenhou

import (
	"os"
	"slices"
	"testing"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
	"github.com/MahjongRepository/ronin/backend/game/internal/replay"
)

const (
	dealer        = 0
	dragonCaller  = 1
	dragonFeeder  = 2
	sou9Discarder = 3
	kanCaller     = 1
)

func daisangenRonReplay(t *testing.T) []byte {
	t.Helper()
	dragons := copies(t, 2, "567z")
	callerDiscards := copies(t, 0, "123z")
	north, sou9 := copyOf(t, 0, "4z"), copyOf(t, 1, "9s")
	wall := stagedWall{
		hands: [tile.MaxSeats][]tile.TileID{
			join(dragons[:1], copies(t, 1, "123456789m123p")),
			join(copies(t, 0, "556677z123m9s"), callerDiscards),
			join(dragons[1:], copies(t, 2, "2468m2468p246s")),
			join(copies(t, 2, "1357m1357p1357s"), copies(t, 3, "9m")),
		},
		draws: join(copies(t, 2, "9s"), copies(t, 1, "99p"), []tile.TileID{north, sou9}),
	}

	feeders := []int{dealer, dragonFeeder, dragonFeeder}
	var actions []replay.SeatAction
	for i, dragon := range dragons {
		pair := copies(t, 0, []string{"55z", "66z", "77z"}[i])
		actions = append(actions,
			act(t, feeders[i], play.DiscardAction(dragon)),
			act(t, dragonCaller, play.PonAction([2]tile.TileID(pair))),
			act(t, dragonCaller, play.DiscardAction(callerDiscards[i])))
	}

	actions = append(actions,
		act(t, dragonFeeder, play.DiscardAction(north)),
		act(t, sou9Discarder, play.DiscardAction(sou9)),
		act(t, dealer, play.RonAction()),
		act(t, dragonCaller, play.RonAction()))
	start := play.Some(play.StartPosition{
		Scores: [tile.MaxSeats]int{25000, 25000, 25000, 24000}, Honba: 1, RiichiSticks: 1,
	})
	return playedReplay(t, stagedSetup(t, wall, start), actions)
}

func TestConvert_WhenADaisangenDoubleRonFollowsALiablePon_ShouldWriteEachWinFromTheScoresTheOneBeforeLeft(t *testing.T) {
	xml := converted(t, daisangenRonReplay(t))

	got := tags(xml, agariTags)
	want := []string{
		`<AGARI ba="1,1" hai="1,5,9,13,17,21,25,29,33,37,41,45,105,106" machi="105" ten="40,3900,0" yaku="24,2"` +
			` doraHai="113" who="0" fromWho="3" sc="250,52,250,0,250,0,240,-42" />`,
		`<AGARI ba="1,0" hai="0,4,8,104,105" m="51817,50281,48747" machi="105" ten="40,32000,5" yakuman="39"` +
			` doraHai="113" who="1" fromWho="3" paoWho="2" sc="302,0,250,320,250,-160,198,-160"` +
			` owari="302,10.2,570,67.0,90,-31.0,38,-46.2" />`,
	}
	if !slices.Equal(got, want) {
		t.Errorf("AGARI tags =\n%q\nwant\n%q", got, want)
	}

	log := convertedJSON(t, daisangenRonReplay(t))
	assertJSON(t, "result row", log.Log[0][resultSlot], `["和了",[5200,0,0,-4200],[0,3,0,"40符2飜3900点","一気通貫(2飜)"],`+
		`[0,32000,-16000,-16000],[1,3,2,"役満32000点","大三元(役満)"]]`)
}

func TestConvert_WhenAnAddedKanCallerWinsOnTheRinshanTile_ShouldListOnlyTheKanAmongItsMelds(t *testing.T) {
	pon3p, added3p := copyOf(t, 2, "3p"), copyOf(t, 3, "3p")
	ponDiscard, west := copyOf(t, 0, "4z"), copyOf(t, 1, "3z")
	souths := copies(t, 1, "222z")
	wall := stagedWall{
		hands: [tile.MaxSeats][]tile.TileID{
			join([]tile.TileID{pon3p}, copies(t, 1, "1357m1357s1579p")),
			join(copies(t, 0, "33p123456789m3z"), []tile.TileID{ponDiscard}),
			join(copies(t, 2, "2468m2468s2468p"), copies(t, 2, "7z")),
			join(copies(t, 3, "2468m2468s2468p"), copies(t, 3, "7z")),
		},
		draws:   join(souths, copies(t, 1, "4z"), []tile.TileID{added3p}),
		rinshan: []tile.TileID{west},
	}
	actions := []replay.SeatAction{
		act(t, dealer, play.DiscardAction(pon3p)),
		act(t, kanCaller, play.PonAction([2]tile.TileID(copies(t, 0, "33p")))),
		act(t, kanCaller, play.DiscardAction(ponDiscard)),
		act(t, 2, play.DiscardAction(souths[1])),
		act(t, 3, play.DiscardAction(souths[2])),
		act(t, dealer, play.DiscardAction(copyOf(t, 1, "4z"))),
		act(t, kanCaller, play.KanAction(play.KanAdded, added3p)),
		act(t, kanCaller, play.TsumoAction()),
	}

	content := playedReplay(t, stagedSetup(t, wall, play.Option[play.StartPosition]{}), actions)
	xml := converted(t, content)
	if got := tags(xml, callTags); !slices.Equal(got, []string{`<N who="1" m="18027" />`, `<N who="1" m="18035" />`}) {
		t.Errorf("N tags = %q, want the pon then its added kan", got)
	}

	agari := `<AGARI ba="0,0" hai="0,4,8,12,16,20,24,28,32,116,117" m="18035" machi="117"`
	if got := tags(xml, agariMachiTags); !slices.Equal(got, []string{agari}) {
		t.Errorf("AGARI = %q, want %q", got, agari)
	}

	kyoku := convertedJSON(t, content).Log[0]
	assertJSON(t, "caller's draw row", drawRow(kyoku, kanCaller), `["p232323",23,43]`)
	assertJSON(t, "caller's discard row", discardRow(kyoku, kanCaller), `[44,"k23232323"]`)
	assertJSON(t, "result row", kyoku[resultSlot], `["和了",[-2600,5200,-1300,-1300],`+
		`[1,1,1,"40符3飜1300-2600点","嶺上開花(1飜)","一気通貫(1飜)","赤ドラ(1飜)"]]`)
}

func TestConvert_WhenARiichiPlayerIsTheSecondRonWinnerUnderRRC_ShouldGiveEachWinTheSticksItTook(t *testing.T) {
	riichiDiscard, ronTile := copyOf(t, 0, "2z"), copyOf(t, 2, "5p")
	wall := stagedWall{
		hands: [tile.MaxSeats][]tile.TileID{
			copies(t, 0, "234m567m234p678s5p"),
			copies(t, 1, "234m567m678p345s5p"),
			copies(t, 2, "2468m2468p2468s9m"),
			copies(t, 3, "1357m1357p1357s9m"),
		},
		draws: join(copies(t, 0, "1z"), []tile.TileID{riichiDiscard}, copies(t, 0, "3z"), []tile.TileID{ronTile}),
	}
	actions := []replay.SeatAction{
		act(t, dealer, play.DiscardAction(copyOf(t, 0, "1z"))),
		act(t, 1, play.RiichiAction(riichiDiscard)),
		act(t, 2, play.DiscardAction(copyOf(t, 0, "3z"))),
		act(t, 3, play.DiscardAction(ronTile)),
		act(t, dealer, play.RonAction()),
		act(t, 1, play.RonAction()),
	}
	setup := stagedSetup(t, wall, play.Some(play.StartPosition{
		Scores: [tile.MaxSeats]int{30000, 30000, 30000, 29000}, Honba: 1, RiichiSticks: 1,
	}))
	setup.Ruleset = play.RulesetRRC4P

	content := playedReplay(t, setup, actions)
	got := tags(converted(t, content), agariBa)
	if want := []string{`<AGARI ba="1,1"`, `<AGARI ba="1,1"`}; !slices.Equal(got, want) {
		t.Errorf("AGARI ba = %q, want %q", got, want)
	}

	assertJSON(t, "ura indicators", convertedJSON(t, content).Log[0][uraSlot], `[46]`)
}

const openKanCaller, openKanFeeder, rinshanRonWinner = 0, 1, 2

func TestConvertJSON_WhenAnOpenKanCallerPlaysItsRinshanTile_ShouldKeepTheKanPlaceholderOnlyBeforeALaterDiscard(t *testing.T) {
	tests := []struct {
		name     string
		rinshan  tile.TileID
		ending   replay.SeatAction
		draws    string
		discards string
		dora     string
	}{
		{
			name:     "a discarded rinshan tile dealt into a ron follows the placeholder",
			rinshan:  copyOf(t, 0, "9s"),
			ending:   act(t, rinshanRonWinner, play.RonAction()),
			draws:    `[41,"474747m47",39]`,
			discards: `[60,0,60]`,
			dora:     `[44,44]`,
		},
		{
			name:     "a rinshan tsumo drops the placeholder",
			rinshan:  copyOf(t, 1, "1p"),
			ending:   act(t, openKanCaller, play.TsumoAction()),
			draws:    `[41,"474747m47",21]`,
			discards: `[60]`,
			dora:     `[44]`,
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			east, chun := copyOf(t, 0, "1z"), copyOf(t, 3, "7z")
			wall := stagedWall{
				hands: [tile.MaxSeats][]tile.TileID{
					copies(t, 0, "777z123456789m1p"),
					join(copies(t, 2, "2468m"), copies(t, 3, "1357m2468s1z")),
					copies(t, 1, "123456789m999p9s"),
					copies(t, 2, "2468p2468s1357s2z"),
				},
				draws:   []tile.TileID{east, chun},
				rinshan: []tile.TileID{tc.rinshan},
			}
			actions := []replay.SeatAction{
				act(t, openKanCaller, play.DiscardAction(east)),
				act(t, openKanFeeder, play.DiscardAction(chun)),
				act(t, openKanCaller, play.KanAction(play.KanOpen, chun)),
			}
			if tc.ending.Action.Kind() == play.ActionRon {
				actions = append(actions, act(t, openKanCaller, play.DiscardAction(tc.rinshan)))
			}

			actions = append(actions, tc.ending)
			kyoku := convertedJSON(t, playedReplay(t, stagedSetup(t, wall, play.Option[play.StartPosition]{}), actions)).Log[0]
			assertJSON(t, "caller's draw row", drawRow(kyoku, openKanCaller), tc.draws)
			assertJSON(t, "caller's discard row", discardRow(kyoku, openKanCaller), tc.discards)
			assertJSON(t, "dora indicators", kyoku[doraSlot], tc.dora)
		})
	}
}

func TestConvertJSON_WhenARecordedDealerTsumoIsADoubleYakuman_ShouldWriteTheHandLevelAmount(t *testing.T) {
	const path = "../wire/testdata/rewritten/double_yakuman.msgpack"
	content, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("read %s: %v", path, err)
	}

	assertJSON(t, "result row", convertedJSON(t, content).Log[0][resultSlot],
		`["和了",[96000,-32000,-32000,-32000],[0,0,0,"役満32000点∀","国士無双１３面(役満)"]]`)
}

func TestPointString_WhenGivenEachPayment_ShouldWriteTenhouPaymentWithItsLimitOrFuAndHan(t *testing.T) {
	tests := []struct {
		hand  handValue
		paid  payment
		table tile.Table
		want  string
	}{
		{hand: handValue{limit: "none", fu: 30, han: 2, points: 20}, paid: paidByRon, want: "30符2飜2000点"},
		{hand: handValue{limit: "none", fu: 30, han: 4, points: 77}, paid: paidByRon, want: "30符4飜7700点"},
		{hand: handValue{limit: "yakuman", points: 640}, paid: paidByRon, want: "役満64000点"},
		{hand: handValue{limit: "none", fu: 30, han: 3, points: 60}, paid: paidByDealerTsumo, want: "30符3飜2000点∀"},
		{hand: handValue{limit: "haneman", points: 180}, paid: paidByDealerTsumo, want: "跳満6000点∀"},
		{hand: handValue{limit: "none", fu: 30, han: 1, points: 11}, paid: paidByNonDealerTsumo, want: "30符1飜300-500点"},
		{hand: handValue{limit: "mangan", points: 80}, paid: paidByNonDealerTsumo, want: "満貫2000-4000点"},
		{hand: handValue{limit: "kazoe_yakuman", points: 320}, paid: paidByNonDealerTsumo, want: "役満8000-16000点"},
		{hand: handValue{limit: "none", fu: 40, han: 3, points: 39}, paid: paidByNonDealerTsumo, table: tile.ThreePlayer, want: "40符3飜1300-2600点"},
		{hand: handValue{limit: "none", fu: 30, han: 1, points: 8}, paid: paidByNonDealerTsumo, table: tile.ThreePlayer, want: "30符1飜300-500点"},
		{hand: handValue{limit: "mangan", points: 80}, paid: paidByDealerTsumo, table: tile.ThreePlayer, want: "満貫4000点∀"},
	}

	for _, tc := range tests {
		if got, ok := pointString(tc.hand, tc.paid, tc.table); !ok || got != tc.want {
			t.Errorf("pointString(%+v, %d) = %q, %t; want %q", tc.hand, tc.paid, got, ok, tc.want)
		}
	}

	if _, ok := pointString(handValue{limit: "double_mangan", points: 80}, paidByRon, tile.FourPlayer); ok {
		t.Error("pointString wrote a hand limit Tenhou has no name for")
	}
}
