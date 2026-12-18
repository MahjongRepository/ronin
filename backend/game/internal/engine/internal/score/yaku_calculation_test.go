package score_test

import (
	"testing"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine/internal/meld"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/internal/score"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
)

func TestEstimateHandValue_WhenHandIsClosed_ShouldScoreItsYakuAndFu(t *testing.T) {
	yakuCheckCases(t, defaultRules(),
		yakuCase{
			hand: "11m123345p678s666z", winTile: "3p", situation: tsumo(),
			want: yakuHan(2, 40, play.YakuTsumo, play.YakuHatsu),
		},
		yakuCase{hand: "234789m12345666p", winTile: "6p", situation: ron(), want: yakuHan(1, 30, play.YakuPinfu)},
		yakuCase{
			hand: "34555789p678s555z", winTile: "5p", situation: tsumo(),
			want: yakuHan(2, 40, play.YakuTsumo, play.YakuHaku),
		},
		yakuCase{hand: "678m88p123345678s", winTile: "3s", situation: ron(), want: yakuHan(1, 30, play.YakuPinfu)},
		yakuCase{hand: "123456m456p12399s", winTile: "1s", situation: ron(), want: yakuHan(1, 30, play.YakuPinfu)},
		yakuCase{
			hand: "456m12367778p678s", winTile: "7p", situation: withRiichi(ron()),
			want: yakuHan(1, 40, play.YakuRiichi),
		},
		yakuCase{
			hand: "345m999p67778s222z", winTile: "7s",
			situation: yakuWith(yakuWinds(tile.West, tile.North), score.WinTsumo),
			want:      yakuHan(1, 40, play.YakuTsumo),
		},
		yakuCase{
			hand: "345m33445577789s", winTile: "7s", situation: tsumo(),
			want: yakuHan(2, 30, play.YakuTsumo, play.YakuIipeikou),
		},
		yakuCase{hand: "12333456789m345s", winTile: "3m", situation: ron(), want: yakuHan(2, 40, play.YakuIttsu)},
		yakuCase{hand: "567m12333345p555z", winTile: "3p", situation: ron(), want: yakuHan(1, 40, play.YakuHaku)},
		yakuCase{
			hand: "567p3334444555s77z", winTile: "3s", melds: []meld.Meld{closedKan(t, "4444s")},
			situation: withRiichi(ron()), want: yakuHan(1, 60, play.YakuRiichi),
		},
	)
}

func TestEstimateHandValue_WhenHandIsOpen_ShouldScoreItsYakuFuAndDora(t *testing.T) {
	yakuCheckCases(t, defaultRules(),
		yakuCase{
			hand: "112233999p11177z", winTile: "9p",
			melds:     []meld.Meld{pon(t, "111z"), chi(t, "123p"), chi(t, "123p")},
			situation: yakuWinds(tile.West, tile.South),
			want:      yakuHan(3, 30, play.YakuChantai, play.YakuHonitsu),
		},
		yakuCase{
			hand: "22244456799p4444z", winTile: "2p", melds: []meld.Meld{openKan(t, "4444z")},
			situation: ron(), dora: yakuIndicators(t, "3s3z"),
			want: yakuHanWithDora(6, 50, play.DoraCount{Dora: 4}, play.YakuHonitsu),
		},
		yakuCase{
			hand: "111123666789s11z", winTile: "1s", melds: []meld.Meld{pon(t, "666s")},
			situation: yakuWinds(tile.East, tile.South), dora: yakuIndicators(t, "4z"),
			want: yakuHanWithDora(4, 40, play.DoraCount{Dora: 2}, play.YakuHonitsu),
		},
		yakuCase{
			hand: "12333p567s666777z", winTile: "3p", melds: []meld.Meld{pon(t, "666z"), pon(t, "777z")},
			situation: ron(), want: yakuHan(2, 30, play.YakuHatsu, play.YakuChun),
		},
		yakuCase{
			hand: "11156677899m7777z", winTile: "7m",
			melds:     []meld.Meld{openKan(t, "7777z"), pon(t, "111m"), chi(t, "678m")},
			situation: ron(), want: yakuHan(3, 40, play.YakuChun, play.YakuHonitsu),
		},
	)
}

func TestEstimateHandValue_WhenOpenHandIsFlushOrYakuhai_ShouldScoreTheOpenHan(t *testing.T) {
	yakuCheckCases(t, defaultRules(),
		yakuCase{
			hand: "122223777888m66z", winTile: "2m", melds: []meld.Meld{chi(t, "123m"), pon(t, "777m")},
			situation: ron(), want: yakuHan(2, 30, play.YakuHonitsu),
		},
		yakuCase{
			hand: "11144678888p444z", winTile: "8p",
			melds:     []meld.Meld{pon(t, "444z"), pon(t, "111p"), pon(t, "888p")},
			situation: ron(), want: yakuHan(2, 30, play.YakuHonitsu),
		},
		yakuCase{
			hand: "112233667788p22z", winTile: "3p", melds: []meld.Meld{chi(t, "123p")},
			situation: yakuWinds(tile.West, tile.North), want: yakuHan(2, 30, play.YakuHonitsu),
		},
		yakuCase{
			hand: "11123456777888s", winTile: "4s",
			melds:     []meld.Meld{chi(t, "123s"), pon(t, "777s"), pon(t, "888s")},
			situation: tsumo(), want: yakuHan(5, 30, play.YakuChinitsu),
		},
		yakuCase{
			hand: "112233789s55777z", winTile: "2s", melds: []meld.Meld{chi(t, "123s")},
			situation: ron(), want: yakuHan(4, 40, play.YakuChun, play.YakuChantai, play.YakuHonitsu),
		},
		yakuCase{
			hand: "234777888999p22z", winTile: "9p", melds: []meld.Meld{chi(t, "234p"), chi(t, "789p")},
			situation: yakuWinds(tile.West, tile.North), want: yakuHan(2, 30, play.YakuHonitsu),
		},
		yakuCase{
			hand: "444m77888899p777z", winTile: "8p", melds: []meld.Meld{pon(t, "777z"), pon(t, "444m")},
			situation: tsumo(), want: yakuHan(1, 30, play.YakuChun),
		},
		yakuCase{
			hand: "34567777889p555z", winTile: "7p", melds: []meld.Meld{chi(t, "345p")},
			situation: ron(), want: yakuHan(3, 30, play.YakuHaku, play.YakuHonitsu),
		},
	)
}
