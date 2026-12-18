package score_test

import (
	"reflect"
	"testing"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine/internal/meld"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/internal/score"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
)

func yakuSeatWindCases(honor string, wind, otherRoundWind tile.Wind, seatYaku, roundYaku play.YakuID) []yakuCase {
	hand := "23422m234567s" + honor + honor + honor + "z"
	winTile := honor + "z"

	return []yakuCase{
		{
			hand: hand, winTile: winTile, situation: yakuWinds(wind, otherRoundWind),
			want: yakuHan(1, 40, seatYaku),
		},
		{
			hand: hand, winTile: winTile, situation: yakuWinds(wind, wind),
			want: yakuHan(2, 40, seatYaku, roundYaku),
		},
	}
}

func TestEstimateHandValue_WhenSevenPairs_ShouldScoreChiitoitsuAt25Fu(t *testing.T) {
	yakuCheckCases(t, defaultRules(), yakuCase{
		hand: "113355m11p113355s", winTile: "1p", situation: ron(), want: yakuHan(2, 25, play.YakuChiitoitsu),
	})
}

func TestEstimateHandValue_WhenAllSimples_ShouldScoreOpenTanyaoOnlyUnderItsRule(t *testing.T) {
	hand := "234567m22p234567s"
	melds := []meld.Meld{chi(t, "234s")}
	openTanyao := defaultRules()
	openTanyao.OpenTanyao = true

	yakuCheckCases(t, defaultRules(),
		yakuCase{
			hand: hand, winTile: "7m", situation: withRiichi(ron()),
			want: yakuHan(3, 30, play.YakuRiichi, play.YakuPinfu, play.YakuTanyao),
		},
		yakuCase{hand: hand, winTile: "7m", melds: melds, situation: ron(), wantErr: score.NoYakuError{}},
	)

	yakuCheckCases(t, openTanyao, yakuCase{
		hand: hand, winTile: "7m", melds: melds, situation: ron(), want: yakuHan(1, 30, play.YakuTanyao),
	})
}

func TestEstimateHandValue_WhenClosedRyanmenHandHasNoFu_ShouldScorePinfu(t *testing.T) {
	yakuCheckCases(t, defaultRules(),
		yakuCase{hand: "123456m55p123456s", winTile: "6m", situation: ron(), want: yakuHan(1, 30, play.YakuPinfu)},
		yakuCase{hand: "123555m55p123456s", winTile: "5m", situation: ron(), wantErr: score.NoYakuError{}},
		yakuCase{hand: "123456m55p111456s", winTile: "6m", situation: ron(), wantErr: score.NoYakuError{}},
		yakuCase{hand: "123456m55p123456s", winTile: "3s", situation: ron(), wantErr: score.NoYakuError{}},
		yakuCase{hand: "123456m55p123567s", winTile: "6s", situation: ron(), wantErr: score.NoYakuError{}},
		yakuCase{hand: "22456678m123678p", winTile: "2m", situation: ron(), wantErr: score.NoYakuError{}},
		yakuCase{
			hand: "123456m123678s11z", winTile: "6s", situation: yakuWinds(tile.East, tile.West),
			wantErr: score.NoYakuError{},
		},
		yakuCase{
			hand: "123456m123678s22z", winTile: "6s", situation: yakuWinds(tile.West, tile.North),
			want: yakuHan(1, 30, play.YakuPinfu),
		},
		yakuCase{
			hand: "123456m456p12399s", winTile: "1m", melds: []meld.Meld{chi(t, "123s")}, situation: ron(),
			wantErr: score.NoYakuError{},
		},
	)
}

func TestEstimateHandValue_WhenPinfuTsumoTakesFu_ShouldDropPinfu(t *testing.T) {
	rules := defaultRules()
	rules.FuForPinfuTsumo = true

	yakuCheckCases(t, rules, yakuCase{
		hand: "123456m55p123456s", winTile: "6m", situation: tsumo(), want: yakuHan(1, 30, play.YakuTsumo),
	})
}

func TestEstimateHandValue_WhenTwoIdenticalSequences_ShouldScoreIipeikouOnlyClosed(t *testing.T) {
	hand := "333m12344p112233s"

	yakuCheckCases(t, defaultRules(),
		yakuCase{hand: hand, winTile: "3m", situation: ron(), want: yakuHan(1, 40, play.YakuIipeikou)},
		yakuCase{
			hand: hand, winTile: "3m", melds: []meld.Meld{chi(t, "123s")}, situation: ron(),
			wantErr: score.NoYakuError{},
		},
	)
}

func TestEstimateHandValue_WhenTwoIipeikou_ShouldScoreRyanpeikouOnlyClosed(t *testing.T) {
	hand := "33m223344p112233s"

	yakuCheckCases(t, defaultRules(),
		yakuCase{hand: hand, winTile: "3p", situation: ron(), want: yakuHan(3, 40, play.YakuRyanpeikou)},
		yakuCase{
			hand: hand, winTile: "3p", melds: []meld.Meld{chi(t, "123s")}, situation: ron(),
			wantErr: score.NoYakuError{},
		},
	)
}

func TestEstimateHandValue_WhenSameSequenceInEverySuit_ShouldScoreSanshokuLessWhenOpen(t *testing.T) {
	hand := "12399m123p123456s"

	yakuCheckCases(t, defaultRules(),
		yakuCase{hand: hand, winTile: "2m", situation: ron(), want: yakuHan(2, 40, play.YakuSanshoku)},
		yakuCase{
			hand: hand, winTile: "2m", melds: []meld.Meld{chi(t, "123s")}, situation: ron(),
			want: yakuHan(1, 30, play.YakuSanshoku),
		},
	)
}

func TestEstimateHandValue_WhenSamePonInEverySuit_ShouldScoreSanshokuDoukou(t *testing.T) {
	yakuCheckCases(t, defaultRules(), yakuCase{
		hand: "222m22245699p222s", winTile: "9p", melds: []meld.Meld{pon(t, "222s")}, situation: ron(),
		want: yakuHan(2, 40, play.YakuSanshokuDoukou),
	})
}

func TestEstimateHandValue_WhenSanshokuDoukouHoldsAKan_ShouldScoreSanshokuDoukou(t *testing.T) {
	yakuCheckCases(t, defaultRules(), yakuCase{
		hand: "222m22245699p2222s", winTile: "9p", melds: []meld.Meld{openKan(t, "2222s")}, situation: ron(),
		want: yakuHan(2, 40, play.YakuSanshokuDoukou),
	})
}

func TestEstimateHandValue_WhenAllPons_ShouldScoreToitoi(t *testing.T) {
	yakuCheckCases(t, defaultRules(),
		yakuCase{
			hand: "333m44555p111333s", winTile: "5p", melds: []meld.Meld{pon(t, "111s"), pon(t, "333s")},
			situation: ron(), want: yakuHan(2, 40, play.YakuToitoi),
		},
		yakuCase{
			hand: "777888999p777s44z", winTile: "9p", melds: []meld.Meld{pon(t, "777s")},
			situation: ron(), want: yakuHan(2, 40, play.YakuToitoi),
		},
	)
}

func TestEstimateHandValue_WhenThreeKans_ShouldScoreSankantsu(t *testing.T) {
	yakuCheckCases(t, defaultRules(), yakuCase{
		hand: "123m446666p11113333s", winTile: "3m",
		melds:     []meld.Meld{openKan(t, "1111s"), openKan(t, "3333s"), openKan(t, "6666p")},
		situation: ron(), want: yakuHan(2, 60, play.YakuSankantsu),
	})
}

func TestEstimateHandValue_WhenAllTerminalsAndHonors_ShouldScoreHonroutou(t *testing.T) {
	yakuCheckCases(t, defaultRules(),
		yakuCase{
			hand: "111m111999s11222z", winTile: "2z", melds: []meld.Meld{pon(t, "111s")},
			situation: yakuWinds(tile.West, tile.North),
			want:      yakuHan(4, 50, play.YakuHonroutou, play.YakuToitoi),
		},
		yakuCase{
			hand: "1199m11p22334466z", winTile: "1m", situation: ron(),
			want: yakuHan(4, 25, play.YakuHonroutou, play.YakuChiitoitsu),
		},
	)
}

func TestEstimateHandValue_WhenThreeConcealedPonsOnTsumo_ShouldScoreSanankou(t *testing.T) {
	yakuCheckCases(t, defaultRules(), yakuCase{
		hand: "333m44555p123444s", winTile: "5p", melds: []meld.Meld{chi(t, "123s")}, situation: tsumo(),
		want: yakuHan(2, 40, play.YakuSanankou),
	})
}

func TestEstimateHandValue_WhenRonCompletesAPon_ShouldCountItOpenUnlessAClosedChiHoldsTheTile(t *testing.T) {
	hand := "111444m777p234s55z"
	riichiRon := withRiichi(ron())

	yakuCheckCases(t, defaultRules(),
		yakuCase{
			hand: hand, winTile: "4s", situation: riichiRon,
			want: yakuHan(3, 50, play.YakuRiichi, play.YakuSanankou),
		},
		yakuCase{hand: hand, winTile: "4m", situation: riichiRon, want: yakuHan(1, 50, play.YakuRiichi)},
		yakuCase{
			hand: hand, winTile: "4m", situation: withRiichi(tsumo()),
			want: yakuHan(4, 40, play.YakuTsumo, play.YakuRiichi, play.YakuSanankou),
		},
		yakuCase{
			hand: hand, winTile: "5z", situation: riichiRon,
			want: yakuHan(3, 50, play.YakuRiichi, play.YakuSanankou),
		},
		yakuCase{
			hand: "444m222234s55777z", winTile: "2s", melds: []meld.Meld{chi(t, "234s")}, situation: ron(),
			want: yakuHan(1, 40, play.YakuChun),
		},
	)

	value := yakuMustValue(t, "444m777p222234s55z", "2s", nil, riichiRon, score.Dora{}, defaultRules())

	got := yakuSummaryOf(value)
	want := yakuHan(3, 50, play.YakuRiichi, play.YakuSanankou)
	if !reflect.DeepEqual(got, want) {
		t.Errorf("EstimateHandValue(444m777p222234s55z on 2s) = %+v, want %+v", got, want)
	}

	wantFu := []score.FuDetail{
		{Fu: 30, Reason: score.FuBase},
		{Fu: 4, Reason: score.FuClosedPon},
		{Fu: 4, Reason: score.FuClosedPon},
		{Fu: 4, Reason: score.FuClosedPon},
		{Fu: 2, Reason: score.FuValuedPair},
	}
	if !reflect.DeepEqual(value.FuDetails, wantFu) {
		t.Errorf("EstimateHandValue(444m777p222234s55z on 2s).FuDetails = %+v, want %+v", value.FuDetails, wantFu)
	}
}

func TestEstimateHandValue_WhenKanIsOneOfThreePons_ShouldCountClosedKanForSanankouButNotOpenKan(t *testing.T) {
	yakuCheckCases(t, defaultRules(),
		yakuCase{
			hand: "1111444m777p234s55z", winTile: "3s", melds: []meld.Meld{closedKan(t, "1111m")},
			situation: withRiichi(tsumo()),
			want:      yakuHan(4, 70, play.YakuTsumo, play.YakuRiichi, play.YakuSanankou),
		},
		yakuCase{
			hand: "1111444m234s55777z", winTile: "3s", melds: []meld.Meld{openKan(t, "1111m")},
			situation: tsumo(), want: yakuHan(1, 60, play.YakuChun),
		},
	)
}

func TestEstimateHandValue_WhenRonTileFitsAClosedChiAndAClosedPon_ShouldKeepSanankou(t *testing.T) {
	value := yakuMustValue(
		t, "444789999p22333z", "9p", nil, yakuWinds(tile.North, tile.East), score.Dora{}, defaultRules(),
	)

	got := yakuSummaryOf(value)
	want := yakuHan(5, 50, play.YakuSanankou, play.YakuHonitsu)
	if !reflect.DeepEqual(got, want) {
		t.Errorf("EstimateHandValue(444789999p22333z on 9p) = %+v, want %+v", got, want)
	}
	if wantLimit := play.Some(play.LimitMangan); value.Limit != wantLimit {
		t.Errorf("EstimateHandValue(444789999p22333z on 9p).Limit = %+v, want %+v", value.Limit, wantLimit)
	}
}

func TestEstimateHandValue_WhenTwoDragonPonsAndADragonPair_ShouldScoreShousangen(t *testing.T) {
	yakuCheckCases(t, defaultRules(), yakuCase{
		hand: "345m123s55666777z", winTile: "7z", situation: ron(),
		want: yakuHan(4, 50, play.YakuHatsu, play.YakuChun, play.YakuShousangen),
	})
}

func TestEstimateHandValue_WhenChiitoitsuHoldsThreeDragonPairs_ShouldNotScoreShousangen(t *testing.T) {
	yakuCheckCases(t, defaultRules(), yakuCase{
		hand: "1122m3344p556677z", winTile: "7z", situation: ron(), want: yakuHan(2, 25, play.YakuChiitoitsu),
	})
}

func TestEstimateHandValue_WhenEveryBlockHoldsATerminalOrHonor_ShouldScoreChantaiLessWhenOpen(t *testing.T) {
	hand := "123789m123s22333z"
	situation := yakuWinds(tile.North, tile.East)

	yakuCheckCases(t, defaultRules(),
		yakuCase{hand: hand, winTile: "3z", situation: situation, want: yakuHan(2, 40, play.YakuChantai)},
		yakuCase{
			hand: hand, winTile: "3z", melds: []meld.Meld{chi(t, "123s")}, situation: situation,
			want: yakuHan(1, 30, play.YakuChantai),
		},
	)
}

func TestEstimateHandValue_WhenEveryBlockHoldsATerminal_ShouldScoreJunchanLessWhenOpen(t *testing.T) {
	hand := "123789m12399p789s"

	yakuCheckCases(t, defaultRules(),
		yakuCase{hand: hand, winTile: "2m", situation: ron(), want: yakuHan(3, 40, play.YakuJunchan)},
		yakuCase{
			hand: hand, winTile: "2m", melds: []meld.Meld{chi(t, "789s")}, situation: ron(),
			want: yakuHan(2, 30, play.YakuJunchan),
		},
	)
}

func TestEstimateHandValue_WhenOneSuitWithHonors_ShouldScoreHonitsuLessWhenOpen(t *testing.T) {
	hand := "123455667m11122z"
	situation := yakuWinds(tile.West, tile.North)

	yakuCheckCases(t, defaultRules(),
		yakuCase{hand: hand, winTile: "2z", situation: situation, want: yakuHan(3, 40, play.YakuHonitsu)},
		yakuCase{
			hand: hand, winTile: "2z", melds: []meld.Meld{chi(t, "123m")}, situation: situation,
			want: yakuHan(2, 30, play.YakuHonitsu),
		},
	)
}

func TestEstimateHandValue_WhenOneSuit_ShouldScoreChinitsuLessWhenOpen(t *testing.T) {
	hand := "11234567677889m"

	yakuCheckCases(t, defaultRules(),
		yakuCase{hand: hand, winTile: "1m", situation: ron(), want: yakuHan(6, 40, play.YakuChinitsu)},
		yakuCase{
			hand: hand, winTile: "1m", melds: []meld.Meld{chi(t, "678m")}, situation: ron(),
			want: yakuHan(5, 30, play.YakuChinitsu),
		},
	)
}

func TestEstimateHandValue_WhenStraightOneToNine_ShouldScoreIttsuLessWhenOpen(t *testing.T) {
	hand := "123456789m123s22z"
	situation := yakuWinds(tile.West, tile.North)

	yakuCheckCases(t, defaultRules(),
		yakuCase{hand: hand, winTile: "3s", situation: situation, want: yakuHan(2, 40, play.YakuIttsu)},
		yakuCase{
			hand: hand, winTile: "3s", melds: []meld.Meld{chi(t, "123m")}, situation: situation,
			want: yakuHan(1, 30, play.YakuIttsu),
		},
	)
}

func TestEstimateHandValue_WhenHonorPon_ShouldScoreItsYaku(t *testing.T) {
	for _, tc := range []struct {
		name  string
		cases []yakuCase
	}{
		{"haku", []yakuCase{{
			hand: "23422m234567s555z", winTile: "5z", situation: ron(), want: yakuHan(1, 40, play.YakuHaku),
		}}},
		{"hatsu", []yakuCase{{
			hand: "23422m234567s666z", winTile: "6z", situation: ron(), want: yakuHan(1, 40, play.YakuHatsu),
		}}},
		{"chun", []yakuCase{{
			hand: "23422m234567s777z", winTile: "7z", situation: ron(), want: yakuHan(1, 40, play.YakuChun),
		}}},
		{"east as seat and round wind", yakuSeatWindCases(
			"1", tile.East, tile.West, play.YakuSeatWindEast, play.YakuRoundWindEast)},
		{"south as seat and round wind", yakuSeatWindCases(
			"2", tile.South, tile.East, play.YakuSeatWindSouth, play.YakuRoundWindSouth)},
		{"west as seat and round wind", yakuSeatWindCases(
			"3", tile.West, tile.East, play.YakuSeatWindWest, play.YakuRoundWindWest)},
		{"north as seat and round wind", yakuSeatWindCases(
			"4", tile.North, tile.East, play.YakuSeatWindNorth, play.YakuRoundWindNorth)},
	} {
		t.Run(tc.name, func(t *testing.T) {
			yakuCheckCases(t, defaultRules(), tc.cases...)
		})
	}
}
