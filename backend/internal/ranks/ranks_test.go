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

func TestSettle_WhenLastsFollowEachOther_ShouldDropToTheMiddleOfTheRankBelow(t *testing.T) {
	newDan1 := ranks.Progress{Rank: ranks.Dan1, Points: 200}
	newDan4 := ranks.Progress{Rank: ranks.Dan4, Points: 400}
	for name, tc := range map[string]struct {
		start       ranks.Progress
		game        ranks.Game
		lastsToDrop int
		want        ranks.Progress
	}{
		"1 dan hanchan": {newDan1, hanchan, 3, ranks.Progress{Rank: ranks.Kyu1, Points: 150}},
		"1 dan tonpuu":  {newDan1, tonpuu, 5, ranks.Progress{Rank: ranks.Kyu1, Points: 150}},
		"4 dan hanchan": {newDan4, hanchan, 3, ranks.Progress{Rank: ranks.Dan3, Points: 300}},
		"4 dan tonpuu":  {newDan4, tonpuu, 5, ranks.Progress{Rank: ranks.Dan3, Points: 300}},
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

func TestSettle_WhenALastTakesADan_ShouldDropItOnlyBelowZero(t *testing.T) {
	for points, want := range map[int]ranks.Outcome{
		200: {After: ranks.Progress{Rank: ranks.Dan4, Points: 0}},
		100: {After: ranks.Progress{Rank: ranks.Dan3, Points: 300}, Change: ranks.Down},
	} {
		if got := (ranks.Progress{Rank: ranks.Dan4, Points: points}).Settle(4, hanchan); got != want {
			t.Errorf("last at %d points = %+v, want %+v", points, got, want)
		}
	}
}

func TestSettle_WhenThePointsReachWhatIsNeeded_ShouldEnterTheNextRankAtItsStartUnlessItIsTheHighest(t *testing.T) {
	for name, tc := range map[string]struct {
		before ranks.Progress
		want   ranks.Outcome
	}{
		"to a kyu": {
			ranks.Progress{Rank: ranks.Kyu2, Points: 50},
			ranks.Outcome{After: ranks.Progress{Rank: ranks.Kyu1, Points: 0}, Change: ranks.Up},
		},
		"to a dan": {
			ranks.Progress{Rank: ranks.Dan3, Points: 550},
			ranks.Outcome{After: ranks.Progress{Rank: ranks.Dan4, Points: 400}, Change: ranks.Up},
		},
		"at 7 dan": {
			ranks.Progress{Rank: ranks.Dan7, Points: 1150},
			ranks.Outcome{After: ranks.Progress{Rank: ranks.Dan7, Points: 1350}},
		},
	} {
		if got := tc.before.Settle(1, hanchan); got != tc.want {
			t.Errorf("%s: outcome = %+v, want %+v", name, got, tc.want)
		}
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

func TestMixFor_WhenTheRankAsksForMoreMediumBotsThanEmptySeats_ShouldFillOnlyTheEmptySeats(t *testing.T) {
	want := ranks.Mix{Medium: 2}
	if got := ranks.MixFor(ranks.Dan3, 2); got != want {
		t.Errorf("mix = %+v, want %+v", got, want)
	}
}
