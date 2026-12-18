package score_test

import (
	"slices"
	"testing"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine/internal/meld"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/internal/rules"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/internal/score"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
)

const yakuHand = "234456m66p123444s"

func TestEstimateHandValue_WhenRiichiRon_ShouldScoreRiichi(t *testing.T) {
	yakuCheckCases(t, defaultRules(), yakuCase{
		hand: yakuHand, winTile: "4s", situation: withRiichi(ron()), want: yakuHan(1, 40, play.YakuRiichi),
	})
}

func TestEstimateHandValue_WhenTsumo_ShouldScoreMenzenTsumoOnlyWhenClosed(t *testing.T) {
	yakuCheckCases(t, defaultRules(),
		yakuCase{hand: yakuHand, winTile: "4s", situation: tsumo(), want: yakuHan(1, 30, play.YakuTsumo)},
		yakuCase{
			hand: yakuHand, winTile: "4s", melds: []meld.Meld{chi(t, "123s")}, situation: tsumo(),
			wantErr: score.NoYakuError{},
		},
	)
}

func TestEstimateHandValue_WhenRiichiIsIppatsu_ShouldAddIppatsu(t *testing.T) {
	situation := ron()
	situation.Riichi = play.Some(play.Riichi{Ippatsu: true})

	yakuCheckCases(t, defaultRules(), yakuCase{
		hand: yakuHand, winTile: "4s", situation: situation,
		want: yakuHan(2, 40, play.YakuRiichi, play.YakuIppatsu),
	})
}

func TestEstimateHandValue_WhenRinshanWin_ShouldAddTsumoOnlyWithClosedKan(t *testing.T) {
	hand := "234456m66p1234444s"
	situation := yakuWith(ron(), score.WinRinshan)

	yakuCheckCases(t, defaultRules(),
		yakuCase{
			hand: hand, winTile: "1s", melds: []meld.Meld{closedKan(t, "4444s")}, situation: situation,
			want: yakuHan(2, 40, play.YakuTsumo, play.YakuRinshan),
		},
		yakuCase{
			hand: hand, winTile: "1s", melds: []meld.Meld{openKan(t, "4444s")}, situation: situation,
			want: yakuHan(1, 30, play.YakuRinshan),
		},
	)
}

func TestEstimateHandValue_WhenChankanWin_ShouldScoreChankan(t *testing.T) {
	yakuCheckCases(t, defaultRules(), yakuCase{
		hand: yakuHand, winTile: "1s", situation: yakuWith(ron(), score.WinChankan),
		want: yakuHan(1, 40, play.YakuChankan),
	})
}

func TestEstimateHandValue_WhenHaiteiWin_ShouldAddTsumoOnlyWhenClosed(t *testing.T) {
	situation := yakuWith(ron(), score.WinHaitei)

	yakuCheckCases(t, defaultRules(),
		yakuCase{
			hand: yakuHand, winTile: "4s", situation: situation,
			want: yakuHan(2, 30, play.YakuTsumo, play.YakuHaitei),
		},
		yakuCase{
			hand: yakuHand, winTile: "4s", melds: []meld.Meld{chi(t, "123s")}, situation: situation,
			want: yakuHan(1, 30, play.YakuHaitei),
		},
	)
}

func TestEstimateHandValue_WhenHouteiWin_ShouldScoreHoutei(t *testing.T) {
	yakuCheckCases(t, defaultRules(), yakuCase{
		hand: yakuHand, winTile: "4s", situation: yakuWith(ron(), score.WinHoutei),
		want: yakuHan(1, 40, play.YakuHoutei),
	})
}

func TestEstimateHandValue_WhenNonDealerRonsOnFirstTurn_ShouldHaveNoYaku(t *testing.T) {
	situation := ron()
	situation.FirstTurn = true

	yakuCheckCases(t, defaultRules(), yakuCase{
		hand: yakuHand, winTile: "4s", situation: situation, wantErr: score.NoYakuError{},
	})
}

func TestEstimateHandValue_WhenRenhouScoresMangan_ShouldPayTheBetterOfManganAndTheHandAlone(t *testing.T) {
	situation := ron()
	situation.FirstTurn = true
	renhouRules := defaultRules()
	renhouRules.Renhou = rules.RenhouMangan
	dora := score.Dora{Indicators: tiles(t, "1m")}

	cases := []struct {
		name, hand, winTile string
		total               int
		yaku                []play.YakuID
	}{
		{name: "yakuless with dora", hand: "123m234p340678s22z", winTile: "2m", total: 8000, yaku: []play.YakuID{play.YakuRenhou}},
		{name: "sanbaiman with dora", hand: "12345678911122m", winTile: "9m", total: 24000, yaku: []play.YakuID{play.YakuIttsu, play.YakuChinitsu}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got, err := valueOf(t, tc.hand, tc.winTile, nil, situation, dora, renhouRules)
			if err != nil {
				t.Fatalf("EstimateHandValue error = %v", err)
			}

			var yaku []play.YakuID
			for _, y := range got.Yaku {
				yaku = append(yaku, y.ID)
			}
			if got.Total != tc.total || !slices.Equal(yaku, tc.yaku) {
				t.Errorf("EstimateHandValue = total %d yaku %v, want %d %v", got.Total, yaku, tc.total, tc.yaku)
			}
		})
	}
}

func TestEstimateHandValue_WhenRiichiIsDouble_ShouldScoreDaburuRiichiAlone(t *testing.T) {
	situation := ron()
	situation.Riichi = play.Some(play.Riichi{Double: true})

	yakuCheckCases(t, defaultRules(), yakuCase{
		hand: yakuHand, winTile: "4s", situation: situation, want: yakuHan(2, 40, play.YakuDaburuRiichi),
	})
}
