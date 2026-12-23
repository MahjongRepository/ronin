package score_test

import (
	"errors"
	"fmt"
	"reflect"
	"testing"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine/internal/meld"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/internal/rules"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/internal/score"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
)

const (
	handPlain       = "123444s234456m66p"
	handPlainKan    = "1234444s234456m66p"
	handTanyaoPinfu = "234567p23455678s"
	handKokushi     = "19m19p119s1234567z"
	handNotWinning  = "123344s234456m66p"
)

func handEstimate(
	tb testing.TB,
	wholeHand, winTile string,
	melds []meld.Meld,
	situation score.Situation,
) (score.HandValue, error) {
	tb.Helper()
	return valueOf(tb, wholeHand, winTile, melds, situation, score.Dora{}, defaultRules())
}

func handValue(
	tb testing.TB,
	wholeHand, winTile string,
	melds []meld.Meld,
	situation score.Situation,
) score.HandValue {
	tb.Helper()
	value, err := handEstimate(tb, wholeHand, winTile, melds, situation)
	if err != nil {
		tb.Fatalf("EstimateHandValue(%s, %s, %+v) error = %v", wholeHand, winTile, situation, err)
	}

	return value
}

func handEstimateConcealed(
	tb testing.TB,
	concealed, winTile string,
	melds []meld.Meld,
	situation score.Situation,
) (score.HandValue, error) {
	tb.Helper()
	h := score.Hand{Concealed: tiles(tb, concealed), WinTile: oneTile(tb, winTile), Melds: melds}
	return score.EstimateHandValue(h, situation, score.Dora{}, defaultRules())
}

func handEstimatePlain(tb testing.TB, situation score.Situation) (score.HandValue, error) {
	tb.Helper()
	return handEstimate(tb, handPlain, "4s", nil, situation)
}

func handEstimatePlainKan(tb testing.TB, situation score.Situation) (score.HandValue, error) {
	tb.Helper()
	return handEstimate(tb, handPlainKan, "1s", []meld.Meld{closedKan(tb, "4444s")}, situation)
}

func handWonBy(win score.Win) score.Situation {
	return score.Situation{Win: win, SeatWind: tile.South, RoundWind: tile.East}
}

func handDealerWonBy(win score.Win) score.Situation {
	return score.Situation{Win: win, SeatWind: tile.East, RoundWind: tile.East}
}

func handOnFirstTurn(situation score.Situation) score.Situation {
	situation.FirstTurn = true
	return situation
}

func handWithIppatsu(situation score.Situation) score.Situation {
	situation.Riichi = play.Some(play.Riichi{Ippatsu: true})
	return situation
}

func handWantErr(tb testing.TB, call string, got, want error) {
	tb.Helper()
	if !errors.Is(got, want) {
		tb.Errorf("%s error = %v, want %v", call, got, want)
	}
}

func handWantValue(tb testing.TB, call string, got, want score.HandValue) {
	tb.Helper()
	if !reflect.DeepEqual(got, want) {
		tb.Errorf("%s =\n%+v\nwant\n%+v", call, got, want)
	}
}

func TestEstimateHandValue_WhenRiichiWithOpenMeld_ShouldReturnOpenHandRiichiError(t *testing.T) {
	melds := []meld.Meld{chi(t, "123s")}

	_, err := handEstimate(t, handPlain, "4s", melds, withRiichi(ron()))
	handWantErr(t, "EstimateHandValue(open riichi)", err, score.OpenHandRiichiError{})
}

func TestEstimateHandValue_WhenTilesDoNotWin_ShouldReturnNotWinningError(t *testing.T) {
	_, err := handEstimate(t, handNotWinning, "4s", nil, ron())
	handWantErr(t, "EstimateHandValue("+handNotWinning+")", err, score.NotWinningError{})
}

func TestEstimateHandValue_WhenHandHasOnlyDora_ShouldReturnNoYakuError(t *testing.T) {
	dora := score.Dora{Indicators: tiles(t, "1m")}

	_, err := valueOf(t, "123m234p340678s22z", "2m", nil, ron(), dora, defaultRules())
	handWantErr(t, "EstimateHandValue(dora without yaku)", err, score.NoYakuError{})
}

func TestEstimateHandValue_WhenRinshanWithoutKan_ShouldReturnRinshanWithoutKanError(t *testing.T) {
	situation := handWonBy(score.WinRinshan)

	_, closedErr := handEstimatePlain(t, situation)
	_, ponErr := handEstimate(t, handPlain, "1s", []meld.Meld{pon(t, "444s")}, situation)
	handWantErr(t, "EstimateHandValue(closed rinshan)", closedErr, score.RinshanWithoutKanError{})
	handWantErr(t, "EstimateHandValue(rinshan with pon)", ponErr, score.RinshanWithoutKanError{})
}

func TestEstimateHandValue_WhenIppatsuOnRinshan_ShouldReturnIppatsuWithRinshanError(t *testing.T) {
	_, err := handEstimatePlainKan(t, handWithIppatsu(handWonBy(score.WinRinshan)))
	handWantErr(t, "EstimateHandValue(ippatsu rinshan)", err, score.IppatsuWithRinshanError{})
}

func TestEstimateHandValue_WhenFirstTurnTsumo_ShouldScoreChiihouForNonDealerAndTenhouForDealer(t *testing.T) {
	for _, tc := range []struct {
		name      string
		situation score.Situation
		yaku      play.YakuID
		payment   play.Payment
		total     int
	}{
		{"chiihou", handOnFirstTurn(tsumo()), play.YakuChiihou, play.TsumoPayment{Dealer: 16000, NonDealer: 8000}, 32000},
		{
			"tenhou",
			handOnFirstTurn(handDealerWonBy(score.WinTsumo)),
			play.YakuTenhou,
			play.DealerTsumoPayment{NonDealer: 16000},
			48000,
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			got, err := handEstimatePlain(t, tc.situation)
			if err != nil {
				t.Fatalf("EstimateHandValue(%s) error = %v", tc.name, err)
			}

			if ids := yakuIDs(got); !reflect.DeepEqual(ids, []play.YakuID{tc.yaku}) {
				t.Errorf("EstimateHandValue(%s).Yaku = %v, want [%v]", tc.name, ids, tc.yaku)
			}
			if want := (play.Yakuman{Count: 1, Fu: play.Some(30)}); got.Value != want {
				t.Errorf("EstimateHandValue(%s).Value = %+v, want %+v", tc.name, got.Value, want)
			}
			if want := play.Some(play.LimitYakuman); got.Limit != want {
				t.Errorf("EstimateHandValue(%s).Limit = %+v, want %+v", tc.name, got.Limit, want)
			}
			if got.Payment != tc.payment || got.Total != tc.total {
				t.Errorf("EstimateHandValue(%s) payment, total = %+v, %d, want %+v, %d",
					tc.name, got.Payment, got.Total, tc.payment, tc.total)
			}
		})
	}
}

func TestEstimateHandValue_WhenFirstTurnRonWithClosedKan_ShouldReturnFirstTurnWithMeldError(t *testing.T) {
	_, err := handEstimatePlainKan(t, handOnFirstTurn(ron()))
	handWantErr(t, "EstimateHandValue(first-turn ron with kan)", err, score.FirstTurnWithMeldError{})
}

func TestEstimateHandValue_WhenFirstTurnWinAfterAnyCall_ShouldReturnFirstTurnWithMeldError(t *testing.T) {
	for _, tc := range []struct {
		name      string
		wholeHand string
		winTile   string
		meld      meld.Meld
		situation score.Situation
	}{
		{"chi", handPlain, "4s", chi(t, "123s"), handOnFirstTurn(ron())},
		{"pon", handPlain, "1s", pon(t, "444s"), handOnFirstTurn(ron())},
		{"open kan", handPlainKan, "1s", openKan(t, "4444s"), handOnFirstTurn(tsumo())},
	} {
		t.Run(tc.name, func(t *testing.T) {
			_, err := handEstimate(t, tc.wholeHand, tc.winTile, []meld.Meld{tc.meld}, tc.situation)
			handWantErr(t, "EstimateHandValue(first turn after "+tc.name+")", err, score.FirstTurnWithMeldError{})
		})
	}
}

func TestEstimateHandValue_WhenFirstTurnWinWithRiichi_ShouldReturnFirstTurnWithRiichiError(t *testing.T) {
	for _, riichi := range []play.Riichi{{}, {Double: true, Ippatsu: true}} {
		t.Run(fmt.Sprintf("%+v", riichi), func(t *testing.T) {
			for _, win := range []score.Win{score.WinRon, score.WinTsumo} {
				situation := handOnFirstTurn(handWonBy(win))
				situation.Riichi = play.Some(riichi)

				_, err := handEstimatePlain(t, situation)
				if !errors.Is(err, score.FirstTurnWithRiichiError{}) {
					t.Errorf("EstimateHandValue(%+v, win %d) error = %v, want %v",
						riichi, win, err, score.FirstTurnWithRiichiError{})
				}
			}
		})
	}
}

func TestEstimateHandValue_WhenDealerRonsOnFirstTurn_ShouldReturnFirstTurnDealerRonError(t *testing.T) {
	_, err := handEstimatePlain(t, handOnFirstTurn(handDealerWonBy(score.WinRon)))
	handWantErr(t, "EstimateHandValue(dealer first-turn ron)", err, score.FirstTurnDealerRonError{})
}

func TestEstimateHandValue_WhenFirstTurnWinIsChankanHouteiOrHaitei_ShouldReturnFirstTurnSpecialWinError(t *testing.T) {
	for _, win := range []score.Win{score.WinChankan, score.WinHoutei, score.WinHaitei} {
		t.Run(fmt.Sprint(win), func(t *testing.T) {
			for _, situation := range []score.Situation{handWonBy(win), handDealerWonBy(win)} {
				_, err := handEstimatePlain(t, handOnFirstTurn(situation))
				if !errors.Is(err, score.FirstTurnSpecialWinError{}) {
					t.Errorf("EstimateHandValue(first turn %+v) error = %v, want %v",
						situation, err, score.FirstTurnSpecialWinError{})
				}
			}
		})
	}
}

func TestEstimateHandValue_WhenWinningTileMatchesPonKind_ShouldScoreHand(t *testing.T) {
	melds := []meld.Meld{pon(t, "111m")}

	got := handValue(t, "111123m456p789s55z", "1m", melds, handWonBy(score.WinHoutei))
	if want := (play.Han{Han: 1, Fu: 30}); got.Value != want {
		t.Errorf("EstimateHandValue(fourth 1m beside a 1m pon).Value = %+v, want %+v", got.Value, want)
	}
}

func TestEstimateHandValue_WhenFiveTilesOfOneKind_ShouldReturnTooManyCopiesError(t *testing.T) {
	for _, tc := range []struct {
		name      string
		concealed string
		winTile   string
		melds     []meld.Meld
		kind      tile.Kind
	}{
		{"in hand", "1111m234567p999s", "1m", nil, 0},
		{"with pon", "11m234567p99s", "9s", []meld.Meld{pon(t, "111m")}, 0},
		{"winning tile and kan", "234567p99s55z", "1m", []meld.Meld{closedKan(t, "1111m")}, 0},
		{"red five", "0555p234567m999s", "5p", nil, 13},
	} {
		t.Run(tc.name, func(t *testing.T) {
			_, err := handEstimateConcealed(t, tc.concealed, tc.winTile, tc.melds, ron())
			handWantErr(t, "EstimateHandValue("+tc.name+")", err, tile.TooManyCopiesError{Kind: tc.kind})
		})
	}
}

func TestEstimateHandValue_WhenHonba_ShouldAddHonbaToEveryPayment(t *testing.T) {
	for _, tc := range []struct {
		situation score.Situation
		payment   play.Payment
		total     int
	}{
		{ron(), play.RonPayment{Discarder: 2600}, 2600},
		{handDealerWonBy(score.WinRon), play.RonPayment{Discarder: 3500}, 3500},
		{tsumo(), play.TsumoPayment{Dealer: 1500, NonDealer: 900}, 3300},
		{handDealerWonBy(score.WinTsumo), play.DealerTsumoPayment{NonDealer: 1500}, 4500},
	} {
		t.Run(fmt.Sprint(tc.total), func(t *testing.T) {
			situation := tc.situation
			situation.Honba = 2

			got := handValue(t, handTanyaoPinfu, "8s", nil, situation)
			if got.Payment != tc.payment || got.Total != tc.total {
				t.Errorf("EstimateHandValue(%+v) payment, total = %+v, %d, want %+v, %d",
					situation, got.Payment, got.Total, tc.payment, tc.total)
			}
		})
	}
}

func TestEstimateHandValue_WhenRiichiSticks_ShouldAddThemToTheTotalOnly(t *testing.T) {
	situation := withRiichi(ron())
	situation.RiichiSticks = 2

	got := handValue(t, handTanyaoPinfu, "8s", nil, situation)
	if want := (play.Han{Han: 3, Fu: 30}); got.Value != want {
		t.Errorf("EstimateHandValue(2 riichi sticks).Value = %+v, want %+v", got.Value, want)
	}
	if want := (play.RonPayment{Discarder: 3900}); got.Payment != want {
		t.Errorf("EstimateHandValue(2 riichi sticks).Payment = %+v, want %+v", got.Payment, want)
	}
	if got.Total != 5900 {
		t.Errorf("EstimateHandValue(2 riichi sticks).Total = %d, want 5900", got.Total)
	}
}

func TestEstimateHandValue_WhenTsumoReadsAsPinfuOrTerminalPon_ShouldPickTerminalPonAt30Fu(t *testing.T) {
	got := handValue(t, "234m11123456777s", "4s", nil, tsumo())
	if han, ok := got.Value.(play.Han); !ok || han.Fu != 30 {
		t.Errorf("EstimateHandValue(234m11123456777s, 4s).Value = %+v, want 30 fu", got.Value)
	}

	want := []score.FuDetail{{Fu: 20, Reason: score.FuBase}, {Fu: 8, Reason: score.FuClosedTerminalPon}, {Fu: 2, Reason: score.FuTsumo}}
	if !reflect.DeepEqual(got.FuDetails, want) {
		t.Errorf("EstimateHandValue(234m11123456777s, 4s).FuDetails = %+v, want %+v", got.FuDetails, want)
	}
}

func TestEstimateHandValue_WhenOpenHandWinsOnPairOfSplitQuad_ShouldScore30Fu(t *testing.T) {
	melds := []meld.Meld{chi(t, "123m")}

	got := handValue(t, "11112233444m555p", "1m", melds, handWonBy(score.WinHoutei))
	if han, ok := got.Value.(play.Han); !ok || han.Fu != 30 {
		t.Errorf("EstimateHandValue(11112233444m555p, 1m).Value = %+v, want 30 fu", got.Value)
	}
}

func TestEstimateHandValue_WhenRiichiPinfuTsumo_ShouldScore3Han20Fu(t *testing.T) {
	got := handValue(t, "234789m12345666p", "6p", nil, withRiichi(tsumo()))
	handWantValue(t, "EstimateHandValue(234789m12345666p, 6p)", got, score.HandValue{
		Value:   play.Han{Han: 3, Fu: 20},
		Payment: play.TsumoPayment{Dealer: 1300, NonDealer: 700},
		Total:   2700,
		Yaku: []score.Yaku{
			{ID: play.YakuTsumo, Han: 1},
			{ID: play.YakuRiichi, Han: 1},
			{ID: play.YakuPinfu, Han: 1},
		},
		FuDetails: []score.FuDetail{{Fu: 20, Reason: score.FuBase}},
	})
}

func TestEstimateHandValue_WhenClosedTanyaoRon_ShouldScore1Han40Fu(t *testing.T) {
	got := handValue(t, "22444m333567p444s", "4s", nil, ron())
	handWantValue(t, "EstimateHandValue(22444m333567p444s, 4s)", got, score.HandValue{
		Value:   play.Han{Han: 1, Fu: 40},
		Payment: play.RonPayment{Discarder: 1300},
		Total:   1300,
		Yaku:    []score.Yaku{{ID: play.YakuTanyao, Han: 1}},
		FuDetails: []score.FuDetail{
			{Fu: 30, Reason: score.FuBase},
			{Fu: 4, Reason: score.FuClosedPon},
			{Fu: 4, Reason: score.FuClosedPon},
			{Fu: 2, Reason: score.FuOpenPon},
		},
	})
}

func TestEstimateHandValue_WhenOpenHandHoldsDoraAndAkaDora_ShouldScoreMangan(t *testing.T) {
	melds := []meld.Meld{pon(t, "555z")}
	dora := score.Dora{Indicators: tiles(t, "6m1p")}

	got, err := valueOf(t, "234067m22p234s555z", "7m", melds, ron(), dora, defaultRules())
	if err != nil {
		t.Fatalf("EstimateHandValue(234067m22p234s555z, 7m) error = %v", err)
	}

	handWantValue(t, "EstimateHandValue(234067m22p234s555z, 7m)", got, score.HandValue{
		Value:     play.Han{Han: 5, Fu: 30},
		Limit:     play.Some(play.LimitMangan),
		Payment:   play.RonPayment{Discarder: 8000},
		Total:     8000,
		Yaku:      []score.Yaku{{ID: play.YakuHaku, Han: 1}},
		Dora:      play.DoraCount{Dora: 3, AkaDora: 1},
		FuDetails: []score.FuDetail{{Fu: 20, Reason: score.FuBase}, {Fu: 4, Reason: score.FuOpenTerminalPon}},
	})
}

func TestEstimateHandValue_WhenUraIndicatorsGiven_ShouldCountUraDoraOnlyWithRiichi(t *testing.T) {
	dora := score.Dora{Indicators: tiles(t, "3s"), UraIndicators: tiles(t, "5p")}
	estimateWith := func(situation score.Situation) score.HandValue {
		value, err := valueOf(t, handPlain, "4s", nil, situation, dora, defaultRules())
		if err != nil {
			t.Fatalf("EstimateHandValue(%+v) error = %v", situation, err)
		}

		return value
	}

	riichi := estimateWith(withRiichi(ron()))
	tsumoWin := estimateWith(tsumo())
	if ids := yakuIDs(riichi); !reflect.DeepEqual(ids, []play.YakuID{play.YakuRiichi}) {
		t.Errorf("EstimateHandValue(riichi ron).Yaku = %v, want [%v]", ids, play.YakuRiichi)
	}
	if want := (play.DoraCount{Dora: 3, UraDora: 2}); riichi.Dora != want {
		t.Errorf("EstimateHandValue(riichi ron).Dora = %+v, want %+v", riichi.Dora, want)
	}
	if want := (play.Han{Han: 6, Fu: 40}); riichi.Value != want {
		t.Errorf("EstimateHandValue(riichi ron).Value = %+v, want %+v", riichi.Value, want)
	}
	if want := play.Some(play.LimitHaneman); riichi.Limit != want {
		t.Errorf("EstimateHandValue(riichi ron).Limit = %+v, want %+v", riichi.Limit, want)
	}
	if want := (play.RonPayment{Discarder: 12000}); riichi.Payment != want || riichi.Total != 12000 {
		t.Errorf("EstimateHandValue(riichi ron) payment, total = %+v, %d, want %+v, 12000",
			riichi.Payment, riichi.Total, want)
	}

	if ids := yakuIDs(tsumoWin); !reflect.DeepEqual(ids, []play.YakuID{play.YakuTsumo}) {
		t.Errorf("EstimateHandValue(tsumo).Yaku = %v, want [%v]", ids, play.YakuTsumo)
	}
	if want := (play.DoraCount{Dora: 3}); tsumoWin.Dora != want {
		t.Errorf("EstimateHandValue(tsumo).Dora = %+v, want %+v", tsumoWin.Dora, want)
	}
	if want := (play.Han{Han: 4, Fu: 30}); tsumoWin.Value != want {
		t.Errorf("EstimateHandValue(tsumo).Value = %+v, want %+v", tsumoWin.Value, want)
	}
	if tsumoWin.Limit.OK {
		t.Errorf("EstimateHandValue(tsumo).Limit = %+v, want absent", tsumoWin.Limit)
	}
	if want := (play.TsumoPayment{Dealer: 3900, NonDealer: 2000}); tsumoWin.Payment != want || tsumoWin.Total != 7900 {
		t.Errorf("EstimateHandValue(tsumo) payment, total = %+v, %d, want %+v, 7900",
			tsumoWin.Payment, tsumoWin.Total, want)
	}
}

func handValueWithTwoNorthsSetAside(t *testing.T, wholeHand, winTile string, situation score.Situation) score.HandValue {
	t.Helper()
	h := score.Hand{
		Concealed:      concealedOf(t, wholeHand, winTile, nil),
		WinTile:        oneTile(t, winTile),
		NorthsSetAside: 2,
	}
	dora := score.Dora{Indicators: tiles(t, "3z"), UraIndicators: tiles(t, "3z")}
	value, err := score.EstimateHandValue(h, situation, dora, score.HandRules(rules.Tenhou3P(), tile.ThreePlayer))
	if err != nil {
		t.Fatalf("EstimateHandValue(%s on %s, two Norths set aside) error = %v", wholeHand, winTile, err)
	}

	return value
}

func TestEstimateHandValue_WhenIndicatorsPointToNorthsSetAside_ShouldCountThemAgainForEach(t *testing.T) {
	got := yakuSummaryOf(handValueWithTwoNorthsSetAside(t, "99m123456p234789s", "2p", withRiichi(ron())))

	want := yakuHanWithDora(7, 40, play.DoraCount{Dora: 2, UraDora: 2, NorthDora: 2}, play.YakuRiichi)
	if !reflect.DeepEqual(got, want) {
		t.Errorf("EstimateHandValue(two Norths set aside) = %+v, want %+v", got, want)
	}
}

func TestEstimateHandValue_WhenAYakumanHasNorthsSetAside_ShouldCountNoDora(t *testing.T) {
	got := yakuSummaryOf(handValueWithTwoNorthsSetAside(t, "99m123p555666777z", "2p", withRiichi(ron())))

	want := yakuSummary{Value: play.Yakuman{Count: 1, Fu: play.Some(60)}, Yaku: []play.YakuID{play.YakuDaisangen}}
	if !reflect.DeepEqual(got, want) {
		t.Errorf("EstimateHandValue(yakuman with two Norths set aside) = %+v, want %+v", got, want)
	}
}

func TestEstimateHandValue_WhenKokushiRonOnFirstTurn_ShouldScoreDoubleKokushi(t *testing.T) {
	got := handValue(t, handKokushi, "1s", nil, handOnFirstTurn(ron()))
	if ids := yakuIDs(got); !reflect.DeepEqual(ids, []play.YakuID{play.YakuDaburuKokushiMusou}) {
		t.Errorf("EstimateHandValue(first-turn kokushi).Yaku = %v, want [%v]", ids, play.YakuDaburuKokushiMusou)
	}
	if want := (play.Yakuman{Count: 2}); got.Value != want {
		t.Errorf("EstimateHandValue(first-turn kokushi).Value = %+v, want %+v", got.Value, want)
	}
	if want := play.Some(play.LimitYakuman); got.Limit != want {
		t.Errorf("EstimateHandValue(first-turn kokushi).Limit = %+v, want %+v", got.Limit, want)
	}
	if want := (play.RonPayment{Discarder: 64000}); got.Payment != want {
		t.Errorf("EstimateHandValue(first-turn kokushi).Payment = %+v, want %+v", got.Payment, want)
	}
}

func TestNagashiMangan_WhenDealer_ShouldTakeAManganTsumoFromEach(t *testing.T) {
	got := score.NagashiMangan(tile.East)
	if want := (play.DealerTsumoPayment{NonDealer: 4000}); got != want {
		t.Errorf("NagashiMangan(East) = %+v, want %+v", got, want)
	}
	if got.Sum(3) != 12000 {
		t.Errorf("NagashiMangan(East).Sum() = %d, want 12000", got.Sum(3))
	}
}

func TestNagashiMangan_WhenNonDealer_ShouldTakeAManganTsumoFromEach(t *testing.T) {
	for _, wind := range []tile.Wind{tile.South, tile.West, tile.North} {
		t.Run(fmt.Sprint(wind), func(t *testing.T) {
			got := score.NagashiMangan(wind)
			if want := (play.TsumoPayment{Dealer: 4000, NonDealer: 2000}); got != want {
				t.Errorf("NagashiMangan(%d) = %+v, want %+v", wind, got, want)
			}
			if got.Sum(3) != 8000 {
				t.Errorf("NagashiMangan(%d).Sum() = %d, want 8000", wind, got.Sum(3))
			}
		})
	}
}

func handWantTsumo30FuWithWait(tb testing.TB, call string, got score.HandValue, wait score.FuReason) {
	tb.Helper()
	handWantValue(tb, call, got, score.HandValue{
		Value:   play.Han{Han: 1, Fu: 30},
		Payment: play.TsumoPayment{Dealer: 500, NonDealer: 300},
		Total:   1100,
		Yaku:    []score.Yaku{{ID: play.YakuTsumo, Han: 1}},
		FuDetails: []score.FuDetail{
			{Fu: 20, Reason: score.FuBase},
			{Fu: 4, Reason: score.FuClosedPon},
			{2, wait},
			{Fu: 2, Reason: score.FuTsumo},
		},
	})
}

func TestEstimateHandValue_WhenReadingsRoundToEqualFu_ShouldPickMoreUnroundedFu(t *testing.T) {
	got := handValue(t, "23444m567p789p555s", "4m", nil, tsumo())
	handWantTsumo30FuWithWait(t, "EstimateHandValue(23444m567p789p555s, 4m)", got, score.FuPairWait)
}

func TestEstimateHandValue_WhenReadingsFullyTie_ShouldPickFirstReading(t *testing.T) {
	got := handValue(t, "34445m567p789p555s", "4m", nil, tsumo())
	handWantTsumo30FuWithWait(t, "EstimateHandValue(34445m567p789p555s, 4m)", got, score.FuKanchan)
}

func handTilesFrom136(tb testing.TB, ids []int, aka tile.AkaDora) []tile.Tile {
	tb.Helper()
	read := make([]tile.Tile, 0, len(ids))
	for _, n := range ids {
		id, ok := tile.NewTileID(n)
		if !ok {
			tb.Fatalf("NewTileID(%d) = false, want a tile id", n)
		}

		read = append(read, id.Tile(aka))
	}

	return read
}

func TestEstimateHandValue_WhenTilesReadFrom136IDs_ShouldCountRedFiveOnlyWithAkaDora(t *testing.T) {
	idsWithID52 := []int{4, 5, 12, 13, 14, 44, 45, 46, 52, 56, 60, 84, 85}
	valueFrom136 := func(aka tile.AkaDora) (score.HandValue, error) {
		h := score.Hand{
			Concealed: handTilesFrom136(t, idsWithID52, aka),
			WinTile:   handTilesFrom136(t, []int{86}, aka)[0],
		}
		return score.EstimateHandValue(h, ron(), score.Dora{}, defaultRules())
	}

	plain, plainErr := valueFrom136(tile.AkaDoraDisabled)
	direct, directErr := handEstimate(t, "22444m333567p444s", "4s", nil, ron())
	red, redErr := valueFrom136(tile.AkaDoraEnabled)
	if plainErr != nil || directErr != nil || redErr != nil {
		t.Fatalf("EstimateHandValue(136 ids) errors = %v, %v, %v", plainErr, directErr, redErr)
	}

	handWantValue(t, "EstimateHandValue(136 ids, aka dora disabled)", plain, direct)
	if want := (play.Han{Han: 1, Fu: 40}); plain.Value != want || plain.Dora.AkaDora != 0 {
		t.Errorf("EstimateHandValue(136 ids, aka dora disabled) value, aka dora = %+v, %d, want %+v, 0",
			plain.Value, plain.Dora.AkaDora, want)
	}
	if want := (play.Han{Han: 2, Fu: 40}); red.Value != want || red.Dora.AkaDora != 1 {
		t.Errorf("EstimateHandValue(136 ids, aka dora enabled) value, aka dora = %+v, %d, want %+v, 1",
			red.Value, red.Dora.AkaDora, want)
	}
}
