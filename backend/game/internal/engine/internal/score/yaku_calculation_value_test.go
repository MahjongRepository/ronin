package score_test

import (
	"fmt"
	"reflect"
	"slices"
	"testing"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine/internal/meld"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/internal/score"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
)

func TestEstimateHandValue_WhenIndicatorsPointAtHandTiles_ShouldCountDoraOnlyWithAYaku(t *testing.T) {
	yakuCheckCases(t, defaultRules(),
		yakuCase{
			hand: "456789m345678s55z", winTile: "5s", melds: []meld.Meld{chi(t, "678s")}, situation: ron(),
			dora: yakuIndicators(t, "5s"), wantErr: score.NoYakuError{},
		},
		yakuCase{
			hand: "123456m33p123456s", winTile: "6m", situation: ron(), dora: yakuIndicators(t, "2p"),
			want: yakuHanWithDora(3, 30, play.DoraCount{Dora: 2}, play.YakuPinfu),
		},
		yakuCase{
			hand: "22456678m123678p", winTile: "2m", situation: tsumo(), dora: yakuIndicators(t, "1m2p"),
			want: yakuHanWithDora(4, 30, play.DoraCount{Dora: 3}, play.YakuTsumo),
		},
		yakuCase{
			hand: "678m34577p123345s", winTile: "7p", situation: tsumo(), dora: yakuIndicators(t, "44s"),
			want: yakuHanWithDora(3, 30, play.DoraCount{Dora: 2}, play.YakuTsumo),
		},
		yakuCase{
			hand: "678m345p123345s66z", winTile: "5p", situation: withRiichi(ron()), dora: yakuIndicators(t, "55z"),
			want: yakuHanWithDora(5, 40, play.DoraCount{Dora: 4}, play.YakuRiichi),
		},
		yakuCase{
			hand: "123678m44p123406s", winTile: "4p", situation: tsumo(), dora: yakuIndicators(t, "22p"),
			want: yakuHanWithDora(2, 30, play.DoraCount{AkaDora: 1}, play.YakuTsumo),
		},
		yakuCase{
			hand: "7777m34577p123345s", winTile: "7p", melds: []meld.Meld{closedKan(t, "7777m")},
			situation: tsumo(), dora: yakuIndicators(t, "6m"),
			want: yakuHanWithDora(5, 40, play.DoraCount{Dora: 4}, play.YakuTsumo),
		},
	)
}

func TestEstimateHandValue_WhenHanReachesKazoe_ShouldPayASingleYakuman(t *testing.T) {
	value := yakuMustValue(
		t, "222244466677788m", "7m", []meld.Meld{closedKan(t, "2222m")}, withRiichi(ron()),
		yakuIndicators(t, "1111m"), defaultRules(),
	)

	if got, ok := value.Value.(play.Han); !ok || got.Han != 28 {
		t.Errorf("EstimateHandValue(222244466677788m on 7m).Value = %v, want 28 han", value.Value)
	}
	if want := (play.RonPayment{Discarder: 32000}); value.Payment != want {
		t.Errorf("EstimateHandValue(222244466677788m on 7m).Payment = %+v, want %+v", value.Payment, want)
	}
}

func TestEstimateHandValue_WhenDoraPassSeventyEightHan_ShouldCapHanAt78(t *testing.T) {
	dora := score.Dora{Indicators: slices.Repeat([]tile.Tile{oneTile(t, "1m")}, 20)}

	value := yakuMustValue(
		t, "222244466677788m", "7m", []meld.Meld{closedKan(t, "2222m")}, withRiichi(ron()), dora, defaultRules(),
	)

	if got, ok := value.Value.(play.Han); !ok || got.Han != 78 {
		t.Errorf("EstimateHandValue(222244466677788m on 7m).Value = %v, want 78 han", value.Value)
	}
	if want := (play.RonPayment{Discarder: 32000}); value.Payment != want {
		t.Errorf("EstimateHandValue(222244466677788m on 7m).Payment = %+v, want %+v", value.Payment, want)
	}
	if want := play.Some(play.LimitYakuman); value.Limit != want {
		t.Errorf("EstimateHandValue(222244466677788m on 7m).Limit = %+v, want %+v", value.Limit, want)
	}
}

func TestEstimateHandValue_WhenOpenRonHasNoFuAndOpenPinfuTakesNone_ShouldScore20Fu(t *testing.T) {
	rules := defaultRules()
	rules.OpenTanyao = true
	rules.FuForOpenPinfu = false

	value := yakuMustValue(t, "234567m22p234678s", "6s", []meld.Meld{chi(t, "234s")}, ron(), score.Dora{}, rules)

	got := yakuSummaryOf(value)
	want := yakuHan(1, 20, play.YakuTanyao)
	if !reflect.DeepEqual(got, want) {
		t.Errorf("EstimateHandValue(234567m22p234678s on 6s) = %+v, want %+v", got, want)
	}
	if wantPayment := (play.RonPayment{Discarder: 700}); value.Payment != wantPayment {
		t.Errorf("EstimateHandValue(234567m22p234678s on 6s).Payment = %+v, want %+v", value.Payment, wantPayment)
	}
}

func TestEstimateHandValue_WhenOpenTsumoHasNoOtherFu_ShouldScore30FuWhateverTheOpenPinfuRule(t *testing.T) {
	want := yakuHan(1, 30, play.YakuTanyao)
	wantFu := []score.FuDetail{{Fu: 20, Reason: score.FuBase}, {Fu: 2, Reason: score.FuTsumo}}
	wantPayment := play.TsumoPayment{Dealer: 500, NonDealer: 300}

	for _, fuForOpenPinfu := range []bool{true, false} {
		t.Run(fmt.Sprintf("FuForOpenPinfu=%t", fuForOpenPinfu), func(t *testing.T) {
			rules := defaultRules()
			rules.OpenTanyao = true
			rules.FuForOpenPinfu = fuForOpenPinfu

			value := yakuMustValue(
				t, "234567m22p234678s", "6s", []meld.Meld{chi(t, "234s")}, tsumo(), score.Dora{}, rules,
			)

			if got := yakuSummaryOf(value); !reflect.DeepEqual(got, want) {
				t.Errorf("EstimateHandValue(FuForOpenPinfu=%v) = %+v, want %+v", fuForOpenPinfu, got, want)
			}
			if !reflect.DeepEqual(value.FuDetails, wantFu) {
				t.Errorf("EstimateHandValue(FuForOpenPinfu=%v).FuDetails = %+v, want %+v",
					fuForOpenPinfu, value.FuDetails, wantFu)
			}
			if value.Payment != wantPayment {
				t.Errorf("EstimateHandValue(FuForOpenPinfu=%v).Payment = %+v, want %+v",
					fuForOpenPinfu, value.Payment, wantPayment)
			}
		})
	}
}

func TestEstimateHandValue_WhenHandHoldsRedFives_ShouldCountEachAsAkaDora(t *testing.T) {
	cases := []struct {
		hand string
		han  int
	}{
		{"12305599m406p340s", 4},
		{"12355599m456p345s", 1},
		{"12355599m456p34rs", 2},
		{"12355599m4r6p34rs", 3},
		{"123r5599m4r6p34rs", 4},
		{"123rr599m4r6p34rs", 5},
		{"123rrr99m4r6p34rs", 6},
	}

	for _, c := range cases {
		t.Run(c.hand, func(t *testing.T) {
			yakuCheckCases(t, defaultRules(), yakuCase{
				hand: c.hand, winTile: "9m", situation: tsumo(),
				want: yakuHanWithDora(c.han, 30, play.DoraCount{AkaDora: c.han - 1}, play.YakuTsumo),
			})
		})
	}
}
