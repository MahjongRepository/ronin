package ranks_test

import (
	"slices"
	"testing"

	"github.com/MahjongRepository/ronin/backend/internal/ranks"
)

var (
	hanchan      = ranks.Game{Seats: 4}
	tonpuu       = ranks.Game{Seats: 4, Tonpuu: true}
	sanmaHanchan = ranks.Game{Seats: 3}
)

func TestSettle_WhenLastsFollowEachOther_ShouldDropOnlyFromTheLineAndKeepTheTotal(t *testing.T) {
	newDan1 := ranks.Progress{Rank: ranks.Dan1, Total: 400}
	newDan4 := ranks.Progress{Rank: ranks.Dan4, Total: 1300}
	for name, tc := range map[string]struct {
		start       ranks.Progress
		game        ranks.Game
		lastsToDrop int
		want        ranks.Progress
	}{
		"1 dan hanchan": {newDan1, hanchan, 4, ranks.Progress{Rank: ranks.Kyu1, Total: 100}},
		"1 dan tonpuu":  {newDan1, tonpuu, 7, ranks.Progress{Rank: ranks.Kyu1, Total: 100}},
		"4 dan hanchan": {newDan4, hanchan, 3, ranks.Progress{Rank: ranks.Dan3, Total: 1000}},
		"4 dan tonpuu":  {newDan4, tonpuu, 4, ranks.Progress{Rank: ranks.Dan3, Total: 1000}},
	} {
		t.Run(name, func(t *testing.T) {
			progress := tc.start
			for last := 1; last < tc.lastsToDrop; last++ {
				outcome := progress.Settle(4, tc.game)
				if outcome.Change != ranks.Unchanged || outcome.After.Rank != tc.start.Rank {
					t.Fatalf("last %d = %+v, want the rank kept", last, outcome)
				}

				progress = outcome.After
			}

			want := ranks.Outcome{After: tc.want, Change: ranks.Down}
			if got := progress.Settle(4, tc.game); got != want {
				t.Errorf("last %d = %+v, want %+v", tc.lastsToDrop, got, want)
			}
		})
	}
}

func TestSettle_WhenAnotherPlaceComesBetweenLasts_ShouldRestartTheCount(t *testing.T) {
	progress := ranks.Progress{Rank: ranks.Dan4, Total: 1000, LastsInARow: 2}
	for _, place := range []int{3, 4, 4} {
		progress = progress.Settle(place, hanchan).After
	}

	want := ranks.Progress{Rank: ranks.Dan4, Total: 1000, LastsInARow: 2}
	if progress != want {
		t.Errorf("progress = %+v, want %+v", progress, want)
	}
}

func TestSettle_WhenTheTotalPassesTheNextStart_ShouldGoUpWithTheExtraPoints(t *testing.T) {
	want := ranks.Outcome{After: ranks.Progress{Rank: ranks.Dan1, Total: 550}, Change: ranks.Up}
	if got := (ranks.Progress{Rank: ranks.Kyu1, Total: 350}).Settle(1, hanchan); got != want {
		t.Errorf("outcome = %+v, want %+v", got, want)
	}
}

func TestSchedule_WhenThreePlay_ShouldTreatThirdAsLast(t *testing.T) {
	for rank, want := range map[ranks.Rank][]int{
		ranks.Kyu2: {200, 100, 0},
		ranks.Dan1: {200, 100, -100},
	} {
		if got := ranks.Schedule(rank, sanmaHanchan); !slices.Equal(got, want) {
			t.Errorf("schedule of %s = %v, want %v", rank.Code(), got, want)
		}
	}
}

func TestOutcomes_WhenTheLineCutsALastPlace_ShouldLoseLessThanTheSchedule(t *testing.T) {
	progress := ranks.Progress{Rank: ranks.Dan4, Total: 1100}

	nominal := ranks.Schedule(progress.Rank, hanchan)[3]
	lost := progress.Outcomes(hanchan)[3].After.Total - progress.Total
	if nominal != -200 || lost != -100 {
		t.Errorf("last costs %d on the schedule and %d in the outcome, want -200 and -100", nominal, lost)
	}
}

func TestNextStep_WhenAPromotionReachesSevenDan_ShouldHaveNone(t *testing.T) {
	outcome := ranks.Progress{Rank: ranks.Dan6, Total: 2100}.Settle(1, hanchan)
	if outcome.After.Rank != ranks.Dan7 || outcome.Change != ranks.Up {
		t.Fatalf("outcome = %+v, want 7 dan", outcome)
	}

	if step, hasNext := outcome.After.NextStep(hanchan); hasNext {
		t.Errorf("next step = %+v, want none", step)
	}
}

func TestNextStep_WhenNoPointsAreCollected_ShouldNameTheWorstPlaceThatReachesTheNextRank(t *testing.T) {
	for name, tc := range map[string]struct {
		game ranks.Game
		want ranks.NextStep
	}{
		"hanchan": {hanchan, ranks.NextStep{Rank: ranks.Kyu1, Missing: 100, WorstPlaceOrZero: 2, FirstPays: 200}},
		"tonpuu":  {tonpuu, ranks.NextStep{Rank: ranks.Kyu1, Missing: 100, WorstPlaceOrZero: 1, FirstPays: 100}},
	} {
		if got, hasNext := (ranks.Progress{}).NextStep(tc.game); !hasNext || got != tc.want {
			t.Errorf("%s: next step = %+v, %t, want %+v", name, got, hasNext, tc.want)
		}
	}
}

func TestMixFor_WhenTheRankAsksForMoreMediumBotsThanEmptySeats_ShouldFillOnlyTheEmptySeats(t *testing.T) {
	want := ranks.Mix{Medium: 2}
	if got := ranks.MixFor(ranks.Dan3, 2); got != want {
		t.Errorf("mix = %+v, want %+v", got, want)
	}
}
