package achievements_test

import (
	"encoding/json"
	"fmt"
	"maps"
	"os"
	"slices"
	"strings"
	"testing"

	"github.com/MahjongRepository/ronin/backend/internal/achievements"
)

func unmarshalProgress(t *testing.T, data []byte) achievements.Progress {
	t.Helper()

	var progress achievements.Progress

	err := json.Unmarshal(data, &progress)
	if err != nil {
		t.Fatalf("unmarshal progress: %v", err)
	}

	return progress
}

func TestProgressAdd_WhenModesAlternate_ShouldKeepAStreakUntilAWorsePlaceAndTheBestFourPlayerScore(t *testing.T) {
	var tonpuu, hanchan [achievements.SlotCount]int

	tonpuu[achievements.SlotTonpuuGames] = 1
	hanchan[achievements.SlotHanchanGames] = 1

	var progress achievements.Progress
	for _, game := range []achievements.Game{
		{Counts: hanchan, Place: 1, Score: 52_000},
		{Counts: tonpuu, Place: 1, Score: 41_000},
		{Counts: hanchan, Sanma: true, Place: 2, Score: 70_000},
		{Counts: hanchan, Place: 1},
		{Counts: hanchan, Place: 4},
	} {
		progress = progress.Add(game)
	}

	want := achievements.Progress{
		achievements.SlotTonpuuGames:                        1,
		achievements.SlotHanchanGames:                       4,
		achievements.SlotFourPlayerFirst:                    3,
		achievements.SlotFourPlayerFourth:                   1,
		achievements.SlotSanmaSecond:                        1,
		achievements.SlotFourPlayerFirstStreakBest:          3,
		achievements.SlotFourPlayerSecondOrBetterStreakBest: 3,
		achievements.SlotFourPlayerThirdOrBetterStreakBest:  3,
		achievements.SlotSanmaSecondOrBetterStreak:          1,
		achievements.SlotSanmaSecondOrBetterStreakBest:      1,
		achievements.SlotFourPlayerBestScore:                52_000,
	}
	if progress != want {
		t.Errorf("progress = %v, want %v", progress, want)
	}
}

func TestEvaluate_WhenAchievementsHaveParts_ShouldCountThePartsReached(t *testing.T) {
	missingOneEastHand := achievements.Progress{
		achievements.SlotEastHand:  9,
		achievements.SlotSouthHand: 10,
		achievements.SlotWestHand:  4,
		achievements.SlotNorthHand: 4,
	}
	allWinds := missingOneEastHand
	allWinds[achievements.SlotEastHand]++

	allOneHanButNorthDora := achievements.Progress{
		achievements.SlotMenzenTsumo:  1,
		achievements.SlotRiichi:       1,
		achievements.SlotIppatsu:      1,
		achievements.SlotChankan:      1,
		achievements.SlotRinshan:      1,
		achievements.SlotHaitei:       1,
		achievements.SlotHoutei:       1,
		achievements.SlotPinfu:        1,
		achievements.SlotTanyao:       1,
		achievements.SlotIipeikou:     1,
		achievements.SlotHaku:         1,
		achievements.SlotHatsu:        1,
		achievements.SlotChun:         1,
		achievements.SlotAnySeatWind:  1,
		achievements.SlotAnyRoundWind: 1,
		achievements.SlotDora:         1,
		achievements.SlotAkaDora:      1,
		achievements.SlotUraDora:      5,
	}

	tests := []struct {
		name         string
		progress     achievements.Progress
		id           int
		wantValue    int
		wantUnlocked bool
	}{
		{"three winds at the third grade", missingOneEastHand, 2079, 3, false},
		{"four winds at the third grade", allWinds, 2079, 4, true},
		{"one-han yaku and dora without north dora", allOneHanButNorthDora, 2081, 18, false},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			got := achievements.Evaluate(tc.progress, achievements.Visits{})
			if got.Values[tc.id] != tc.wantValue || got.Unlocked.Has(tc.id) != tc.wantUnlocked {
				t.Errorf("achievement %d = %d, unlocked %v; want %d, %v",
					tc.id, got.Values[tc.id], got.Unlocked.Has(tc.id), tc.wantValue, tc.wantUnlocked)
			}
		})
	}
}

func TestNewlyUnlocked_WhenAGameReachesAGradeAndASetOfParts_ShouldNameOnlyWhatItAdded(t *testing.T) {
	before := achievements.Progress{
		achievements.SlotEastHand:  9,
		achievements.SlotSouthHand: 10,
		achievements.SlotWestHand:  4,
		achievements.SlotNorthHand: 4,
	}
	after := before
	after[achievements.SlotEastHand]++

	want := []achievements.Unlock{{ID: 2020, Tier: achievements.Silver}, {ID: 2079, Tier: achievements.Gold}}
	if got := achievements.NewlyUnlocked(before, after); !slices.Equal(got, want) {
		t.Errorf("unlocked = %v, want %v", got, want)
	}

	if got := achievements.NewlyUnlocked(after, after); len(got) != 0 {
		t.Errorf("unlocked by a game that added nothing = %v, want none", got)
	}
}

func TestEvaluate_WhenProgressIsStored_ShouldReadEverySlotByItsPosition(t *testing.T) {
	stored, err := os.ReadFile("testdata/progress.json")
	if err != nil {
		t.Fatalf("read stored progress: %v", err)
	}

	progress := unmarshalProgress(t, stored).
		Add(achievements.Game{Place: 1}).
		Add(achievements.Game{Sanma: true, Place: 1})

	got := achievements.Evaluate(progress, achievements.Visits{Days: 700, BestStreak: 500}).Values
	want := map[int]int{
		1001: 154, 1004: 158, 1007: 162, 1010: 166, 1013: 170,

		2001: 59, 2004: 61, 2007: 73, 2010: 75, 2013: 105, 2016: 111,
		2018: 45, 2022: 47, 2026: 49, 2030: 51, 2034: 79, 2039: 81, 2044: 83, 2049: 93, 2052: 101,
		2055: 57, 2056: 63, 2057: 65, 2058: 67, 2059: 69, 2060: 53, 2061: 55,
		2062: 77, 2063: 89, 2064: 87, 2065: 85, 2066: 71, 2067: 99, 2068: 97, 2069: 95,
		2070: 103, 2071: 91, 2072: 107, 2073: 109,
		2074: 113, 2075: 115, 2076: 117, 2077: 119, 2078: 43,
		2079: 4, 2080: 3, 2081: 19, 2082: 10, 2083: 4,

		3001: 41,
		3007: 147, 3008: 149, 3009: 127, 3010: 268, 3011: 135, 3012: 131, 3013: 137, 3014: 262,
		3015: 129, 3016: 133, 3017: 268, 3018: 145, 3019: 143, 3020: 141, 3021: 139, 3022: 151,

		4001: 29, 4005: 31, 4009: 4, 4015: 33, 4020: 46, 4025: 1, 4030: 3,
		4035: 6, 4038: 7, 4041: 9, 4044: 11, 4046: 14, 4049: 15, 4052: 17,
		4054: 19, 4057: 21, 4060: 23, 4063: 25, 4066: 33, 4069: 35, 4072: 37, 4075: 39,
		4078: 4, 4079: 27, 4080: 173, 4083: 175, 4086: 60_000, 4089: 177,

		5001: 700, 5014: 500,
	}
	if !maps.Equal(got, want) {
		t.Errorf("values = %v, want %v", got, want)
	}

	shorter := unmarshalProgress(t, []byte("[4,5]"))
	if want := (achievements.Progress{4, 5}); shorter != want {
		t.Errorf("shorter progress = %v, want %v", shorter, want)
	}
}

func TestCatalogue_ShouldGiveEveryAchievementItsOwnSeenBitRisingTargetsAndKnownParts(t *testing.T) {
	taken := make(map[int]bool)
	checkID := func(id int) {
		category, suffix := id/1000, id%1000
		if taken[id] || category < 1 || category > 5 || suffix < 1 || suffix > 128 {
			t.Errorf("id %d is repeated or outside categories 1-5 and suffixes 1-128", id)
		}

		taken[id] = true
	}

	for _, group := range achievements.Catalogue() {
		for _, series := range group.Series {
			previous := 0
			for _, grade := range series.Grades {
				checkID(grade.ID)

				if grade.Target <= previous {
					t.Errorf("grade %d has target %d after %d", grade.ID, grade.Target, previous)
				}

				previous = grade.Target
			}
		}

		for _, single := range group.Singles {
			for _, part := range single.Parts {
				if !taken[part] {
					t.Errorf("achievement %d has the unknown part %d", single.ID, part)
				}
			}

			if len(single.Parts) > 0 && single.Target != len(single.Parts) {
				t.Errorf("achievement %d has target %d and %d parts", single.ID, single.Target, len(single.Parts))
			}

			checkID(single.ID)
		}
	}
}

func textKeys(t *testing.T, path string, namespaces ...string) []string {
	t.Helper()

	content, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("read the texts: %v", err)
	}

	var texts map[string]string
	if err = json.Unmarshal(content, &texts); err != nil {
		t.Fatalf("decode the texts of %s: %v", path, err)
	}

	var keys []string
	for key := range texts {
		namespace, _, _ := strings.Cut(key, ".")
		if slices.Contains(namespaces, namespace) {
			keys = append(keys, key)
		}
	}

	return keys
}

func TestCatalogue_ShouldHaveExactlyTheTextsOfTheClients(t *testing.T) {
	want := []string{"name.unknown"}
	addAchievement := func(id int) {
		want = append(want, fmt.Sprintf("name.%d", id), fmt.Sprintf("condition.%d", id))
	}

	for _, group := range achievements.Catalogue() {
		want = append(want, fmt.Sprintf("group.%d", group.ID), fmt.Sprintf("group_about.%d", group.ID))
		for _, series := range group.Series {
			want = append(want, fmt.Sprintf("series.%d", series.ID()))
			for _, grade := range series.Grades {
				addAchievement(grade.ID)
			}
		}

		for _, single := range group.Singles {
			addAchievement(single.ID)
		}
	}

	const frontend = "../../../frontend/"

	got := append(
		textKeys(t, frontend+"lobby/src/achievements/locales/en.json", "group", "group_about", "series", "name", "condition"),
		textKeys(t, frontend+"shared/src/achievement-names/locales/en.json", "name")...)

	slices.Sort(want)
	slices.Sort(got)
	if !slices.Equal(got, want) {
		t.Errorf("text keys = %v, want %v", got, want)
	}
}
