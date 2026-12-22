package efficiency_test

import (
	"errors"
	"slices"
	"strconv"
	"testing"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine/internal/efficiency"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/internal/shanten"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
)

type wantRow struct {
	discard   string
	shanten   int
	improving string
	tiles     int
}

func TestAnalyze_WhenAKokushiHandDrewAFive_ShouldRankTheTenpaiDiscardFirstAndCountKokushiDrawsInAllModeOnly(t *testing.T) {
	got := mustAnalyze(t, "19m19p19s1234567z5m")

	assertRow(t, "all row 0", got.All.Discards[0], wantRow{"5m", 0, "19m19p19s1234567z", 39})
	assertRow(t, "all row 1", got.All.Discards[1], wantRow{"1m", 1, "19m19p19s1234567z", 39})
	if got.Left[mustTile(t, "1m").Kind()] != 3 {
		t.Errorf("Left[1m] = %d, want 3", got.Left[mustTile(t, "1m").Kind()])
	}

	eastRow := rowOf(t, got.All, "1z")
	if eastRow.Shanten != 1 || !eastRow.Improving.Contains(tile.KindEast) {
		t.Errorf("all 1z row = %+v, want shanten 1 with 1z improving", eastRow)
	}

	if fiveRow := rowOf(t, got.Regular, "5m"); fiveRow.Shanten <= 0 {
		t.Errorf("regular 5m row shanten = %d, want above 0", fiveRow.Shanten)
	}
}

func TestAnalyze_WhenTheHandHasThirteenTiles_ShouldCountItsDrawsAndTheSecondStepBelowTenpai(t *testing.T) {
	tests := []struct {
		hand           string
		allShanten     int
		improving      string
		tiles          int
		secondStep     play.SecondStep
		regularShanten int
	}{
		{"19m19p19s1234567z", 0, "19m19p19s1234567z", 39, play.SecondStep{}, 8},
		{"1133m5577p99s123z", 1, "123z", 9, play.SecondStep{Tiles: 27, Counted: true}, 3},
	}
	for _, tc := range tests {
		t.Run(tc.hand, func(t *testing.T) {
			got := mustAnalyze(t, tc.hand)

			want := play.Acceptance{Improving: kinds(t, tc.improving), Tiles: tc.tiles, SecondStep: tc.secondStep}
			if got.All.Shanten != tc.allShanten || got.All.Draws != want || got.All.Discards != nil {
				t.Errorf("All = %+v, want shanten %d with draws %+v and no rows", got.All, tc.allShanten, want)
			}
			if got.Regular.Shanten != tc.regularShanten {
				t.Errorf("Regular.Shanten = %d, want %d", got.Regular.Shanten, tc.regularShanten)
			}
		})
	}
}

func TestAnalyze_WhenDiscardsKeepOneShantenOrFallBehind_ShouldCountTheSecondStepOfEveryRowBelowTenpai(t *testing.T) {
	got := mustAnalyze(t, "1133m5577p99s1234z")

	if step := rowOf(t, got.All, "4z").SecondStep; step != (play.SecondStep{Tiles: 27, Counted: true}) {
		t.Errorf("all 4z row second step = %+v, want 27 counted: three singles left three times, each to a three-tile wait", step)
	}
	if step := rowOf(t, got.All, "1m").SecondStep; !step.Counted || step.Tiles <= 0 {
		t.Errorf("all 1m row second step = %+v, want one counted for a discard that falls behind to two shanten", step)
	}
}

func TestAnalyze_WhenTwoBestDiscardsTieOnTilesAndKinds_ShouldRankTheLargerSecondStepFirst(t *testing.T) {
	got := mustAnalyze(t, "1166889m567789p7z")

	first, second := got.Regular.Discards[0], got.Regular.Discards[1]
	if first.Discard != mustTile(t, "7z") || first.SecondStep.Tiles != 40 || second.Discard != mustTile(t, "9m") || second.SecondStep.Tiles != 36 {
		t.Errorf("regular rows 0, 1 = %s second step %d, %s second step %d; want 7z 40 before 9m 36",
			first.Discard, first.SecondStep.Tiles, second.Discard, second.SecondStep.Tiles)
	}
	if first.Tiles != second.Tiles || first.Improving.Len() != second.Improving.Len() {
		t.Errorf("rows tie = %d/%d vs %d/%d, want the same kinds and tiles", first.Improving.Len(), first.Tiles, second.Improving.Len(), second.Tiles)
	}
}

func TestAnalyze_WhenAShortHandHasSeveralTenpaiDiscards_ShouldRankThemByTilesThenKindsThenTileOrder(t *testing.T) {
	tests := []struct {
		hand string
		rows []wantRow
	}{
		{"123m456p59s11z7s", []wantRow{{"5s", 0, "8s", 4}, {"9s", 0, "6s", 4}}},
		{"05788m", []wantRow{{"8m", 0, "69m", 8}, {"7m", 0, "58m", 4}, {"5m", 0, "6m", 4}}},
	}
	for _, tc := range tests {
		t.Run(tc.hand, func(t *testing.T) {
			got := mustAnalyze(t, tc.hand)

			for mode, rows := range map[string][]play.DiscardEfficiency{"all": got.All.Discards, "regular": got.Regular.Discards} {
				for i, want := range tc.rows {
					assertRow(t, mode+" row "+strconv.Itoa(i), rows[i], want)
				}
			}
		})
	}
}

func TestAnalyze_WhenTheHandIsComplete_ShouldGiveEveryDiscardTenpai(t *testing.T) {
	got := mustAnalyze(t, "340m456p789s234s11z")

	if got.All.Shanten != shanten.Complete {
		t.Errorf("All.Shanten = %d, want %d", got.All.Shanten, shanten.Complete)
	}
	if len(got.All.Discards) != 13 {
		t.Errorf("rows = %d, want one per distinct kind, 13", len(got.All.Discards))
	}
	redFive := mustTile(t, "0m")
	if !slices.ContainsFunc(got.All.Discards, func(row play.DiscardEfficiency) bool { return row.Discard == redFive }) {
		t.Errorf("rows = %+v, want one discarding 0m", got.All.Discards)
	}
	for _, row := range got.All.Discards {
		if row.Shanten != 0 {
			t.Errorf("row %s shanten = %d, want 0", row.Discard, row.Shanten)
		}
	}
}

func TestAnalyze_WhenTheTableIsSanma_ShouldDrawNo2mTo8mAndRefuseAHandHoldingOne(t *testing.T) {
	tests := []struct {
		hand      string
		shanten   int
		improving string
		tiles     int
	}{
		{"19m123456p123s55z", 1, "19m5z", 8},
		{"1111m9999m11112z", 3, "123456789p123456789s234567z", 95},
	}
	for _, tc := range tests {
		t.Run(tc.hand, func(t *testing.T) {
			got, err := efficiency.Analyze(mustTiles(t, tc.hand), tile.ThreePlayer)
			if err != nil {
				t.Fatalf("Analyze error = %v", err)
			}

			draws := got.All.Draws
			if got.All.Shanten != tc.shanten || draws.Improving != kinds(t, tc.improving) || draws.Tiles != tc.tiles {
				t.Errorf("All = shanten %d, %v, %d tiles; want %+v", got.All.Shanten, slices.Collect(draws.Improving.All()), draws.Tiles, tc)
			}
		})
	}

	_, err := efficiency.Analyze(mustTiles(t, "5m"), tile.ThreePlayer)
	if want := (tile.UnusedKindError{Kind: mustTile(t, "5m").Kind()}); !errors.Is(err, want) {
		t.Errorf("Analyze(5m) error = %v, want %v", err, want)
	}
}

func mustAnalyze(t *testing.T, mpsz string) play.HandAnalysis {
	t.Helper()
	got, err := efficiency.Analyze(mustTiles(t, mpsz), tile.FourPlayer)
	if err != nil {
		t.Fatalf("Analyze(%q) error = %v", mpsz, err)
	}

	return got
}

func assertRow(t *testing.T, name string, got play.DiscardEfficiency, want wantRow) {
	t.Helper()
	if got.Discard != mustTile(t, want.discard) || got.Shanten != want.shanten ||
		got.Improving != kinds(t, want.improving) || got.Tiles != want.tiles {
		t.Errorf("%s = discard %s, shanten %d, %d kinds, %d tiles; want %+v",
			name, got.Discard, got.Shanten, got.Improving.Len(), got.Tiles, want)
	}
}

func rowOf(t *testing.T, efficiencyOfMode play.HandEfficiency, discard string) play.DiscardEfficiency {
	t.Helper()
	for _, row := range efficiencyOfMode.Discards {
		if row.Discard == mustTile(t, discard) {
			return row
		}
	}

	t.Fatalf("no row discards %s", discard)
	return play.DiscardEfficiency{}
}

func kinds(t *testing.T, mpsz string) tile.Kinds {
	t.Helper()
	var set tile.Kinds
	for _, parsed := range mustTiles(t, mpsz) {
		set = set.With(parsed.Kind())
	}

	return set
}

func mustTile(t *testing.T, mpsz string) tile.Tile {
	t.Helper()
	parsed, err := tile.ParseTile(mpsz)
	if err != nil {
		t.Fatalf("ParseTile(%q) error = %v", mpsz, err)
	}

	return parsed
}

func mustTiles(t *testing.T, mpsz string) []tile.Tile {
	t.Helper()
	parsed, err := tile.ParseTiles(mpsz)
	if err != nil {
		t.Fatalf("ParseTiles(%q) error = %v", mpsz, err)
	}

	return parsed
}
