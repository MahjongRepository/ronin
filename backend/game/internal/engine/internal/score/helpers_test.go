package score_test

import (
	"errors"
	"reflect"
	"slices"
	"testing"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine/internal/meld"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/internal/score"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
)

func tiles(tb testing.TB, mpsz string) []tile.Tile {
	tb.Helper()
	parsed, err := tile.ParseTiles(mpsz)
	if err != nil {
		tb.Fatalf("ParseTiles(%q) error = %v", mpsz, err)
	}

	return parsed
}

func oneTile(tb testing.TB, mpsz string) tile.Tile {
	tb.Helper()
	parsed, err := tile.ParseTile(mpsz)
	if err != nil {
		tb.Fatalf("ParseTile(%q) error = %v", mpsz, err)
	}

	return parsed
}

func chi(tb testing.TB, mpsz string) meld.Meld {
	tb.Helper()
	m, err := meld.NewChi([3]tile.Tile(threeTiles(tb, mpsz)))
	if err != nil {
		tb.Fatalf("NewChi(%q) error = %v", mpsz, err)
	}

	return m
}

func pon(tb testing.TB, mpsz string) meld.Meld {
	tb.Helper()
	m, err := meld.NewPon([3]tile.Tile(threeTiles(tb, mpsz)))
	if err != nil {
		tb.Fatalf("NewPon(%q) error = %v", mpsz, err)
	}

	return m
}

func openKan(tb testing.TB, mpsz string) meld.Meld {
	tb.Helper()
	m, err := meld.NewOpenKan([4]tile.Tile(fourTiles(tb, mpsz)))
	if err != nil {
		tb.Fatalf("NewOpenKan(%q) error = %v", mpsz, err)
	}

	return m
}

func closedKan(tb testing.TB, mpsz string) meld.Meld {
	tb.Helper()
	m, err := meld.NewClosedKan([4]tile.Tile(fourTiles(tb, mpsz)))
	if err != nil {
		tb.Fatalf("NewClosedKan(%q) error = %v", mpsz, err)
	}

	return m
}

func threeTiles(tb testing.TB, mpsz string) []tile.Tile {
	tb.Helper()
	parsed := tiles(tb, mpsz)
	if len(parsed) != 3 {
		tb.Fatalf("%q holds %d tiles, want 3", mpsz, len(parsed))
	}

	return parsed
}

func fourTiles(tb testing.TB, mpsz string) []tile.Tile {
	tb.Helper()
	parsed := tiles(tb, mpsz)
	if len(parsed) != 4 {
		tb.Fatalf("%q holds %d tiles, want 4", mpsz, len(parsed))
	}

	return parsed
}

func defaultRules() score.Rules {
	return score.Rules{
		DoubleYakuman: true, FuForOpenPinfu: true, FuForDoubleWindPair: 4, KazoeYakuman: true, RiichiStickValue: 1000, HonbaValue: 300,
	}
}

func ron() score.Situation {
	return score.Situation{Win: score.WinRon, SeatWind: tile.South, RoundWind: tile.East}
}

func tsumo() score.Situation {
	return score.Situation{Win: score.WinTsumo, SeatWind: tile.South, RoundWind: tile.East}
}

func withRiichi(situation score.Situation) score.Situation {
	situation.Riichi = play.Some(play.Riichi{})
	return situation
}

func concealedOf(tb testing.TB, wholeHand, winTile string, melds []meld.Meld) []tile.Tile {
	tb.Helper()
	concealed := tiles(tb, wholeHand)
	taken := []tile.Tile{oneTile(tb, winTile)}
	for _, m := range melds {
		taken = append(taken, m.Tiles()...)
	}

	for _, t := range taken {
		at := slices.Index(concealed, t)
		if at < 0 {
			tb.Fatalf("%q holds no %v of the melds and the winning tile", wholeHand, t)
		}

		concealed = slices.Delete(concealed, at, at+1)
	}

	return concealed
}

func valueOf(
	tb testing.TB,
	wholeHand, winTile string,
	melds []meld.Meld,
	situation score.Situation,
	dora score.Dora,
	rules score.Rules,
) (score.HandValue, error) {
	tb.Helper()
	h := score.Hand{
		Concealed: concealedOf(tb, wholeHand, winTile, melds),
		WinTile:   oneTile(tb, winTile),
		Melds:     melds,
	}
	return score.EstimateHandValue(h, situation, dora, rules)
}

func yakuIDs(value score.HandValue) []play.YakuID {
	ids := make([]play.YakuID, 0, len(value.Yaku))
	for _, y := range value.Yaku {
		ids = append(ids, y.ID)
	}

	return ids
}

type yakuSummary struct {
	Value play.Value
	Yaku  []play.YakuID
	Dora  play.DoraCount
}

type yakuCase struct {
	hand      string
	winTile   string
	melds     []meld.Meld
	situation score.Situation
	dora      score.Dora
	want      yakuSummary
	wantErr   error
}

func yakuSummaryOf(value score.HandValue) yakuSummary {
	return yakuSummary{Value: value.Value, Yaku: yakuIDs(value), Dora: value.Dora}
}

func yakuCheckCases(t *testing.T, rules score.Rules, cases ...yakuCase) {
	t.Helper()
	for _, c := range cases {
		t.Run(c.hand+" on "+c.winTile, func(t *testing.T) {
			value, err := valueOf(t, c.hand, c.winTile, c.melds, c.situation, c.dora, rules)
			if c.wantErr != nil {
				if !errors.Is(err, c.wantErr) {
					t.Errorf("EstimateHandValue(%s on %s) error = %v, want %v", c.hand, c.winTile, err, c.wantErr)
				}

				return
			}

			got := yakuSummaryOf(value)
			if err != nil || !reflect.DeepEqual(got, c.want) {
				t.Errorf("EstimateHandValue(%s on %s) = %+v, %v, want %+v", c.hand, c.winTile, got, err, c.want)
			}
		})
	}
}

func yakuHan(han, fu int, yaku ...play.YakuID) yakuSummary {
	return yakuSummary{Value: play.Han{Han: han, Fu: fu}, Yaku: yaku}
}

func yakuHanWithDora(han, fu int, dora play.DoraCount, yaku ...play.YakuID) yakuSummary {
	return yakuSummary{Value: play.Han{Han: han, Fu: fu}, Yaku: yaku, Dora: dora}
}

func yakuIndicators(t *testing.T, mpsz string) score.Dora {
	t.Helper()
	return score.Dora{Indicators: tiles(t, mpsz)}
}

func yakuWinds(seatWind, roundWind tile.Wind) score.Situation {
	return score.Situation{Win: score.WinRon, SeatWind: seatWind, RoundWind: roundWind}
}

func yakuWith(situation score.Situation, win score.Win) score.Situation {
	situation.Win = win
	return situation
}

func yakuMustValue(
	t *testing.T,
	wholeHand, winTile string,
	melds []meld.Meld,
	situation score.Situation,
	dora score.Dora,
	rules score.Rules,
) score.HandValue {
	t.Helper()
	value, err := valueOf(t, wholeHand, winTile, melds, situation, dora, rules)
	if err != nil {
		t.Fatalf("EstimateHandValue(%s on %s) error = %v", wholeHand, winTile, err)
	}

	return value
}
