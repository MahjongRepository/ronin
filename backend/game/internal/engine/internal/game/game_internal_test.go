package game

import (
	"errors"
	"strings"
	"testing"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine/internal/rng"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/internal/wall"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
)

func seededGame(t *testing.T) Game {
	t.Helper()
	seed, err := rng.ParseSeed(strings.Repeat("ab", rng.SeedBytes))
	if err != nil {
		t.Fatalf("ParseSeed error = %v", err)
	}

	g, _, err := New(play.RulesetTenhou, play.Seeded{Seed: seed}, play.Option[play.StartPosition]{})
	if err != nil {
		t.Fatalf("New error = %v", err)
	}

	return g
}

func TestCheckInvariants_WhenPointsAppearFromNowhere_ShouldFindThem(t *testing.T) {
	g := seededGame(t)
	g.points.ApplyChanges([tile.SeatCount]int{100, 0, 0, 0})

	if err := g.CheckInvariants(); !errors.Is(err, TablePointsError{Found: 100100, Expected: 100000}) {
		t.Errorf("CheckInvariants error = %v, want TablePointsError found 100100", err)
	}
}

func TestCheckInvariants_WhenTheFinalStandingsBreakTheTotals_ShouldFindThem(t *testing.T) {
	g := seededGame(t)
	scores := [tile.SeatCount]int{25000, 25000, 25000, 25000}
	for _, c := range []struct {
		name      string
		standings play.Standings
		want      error
	}{
		{
			name:      "duplicate placements",
			standings: play.Standings{Scores: scores, Placements: [tile.SeatCount]int{1, 2, 2, 4}},
			want:      PlacementsError{Placements: [tile.SeatCount]int{1, 2, 2, 4}},
		},
		{
			name:      "final points off zero",
			standings: play.Standings{Scores: scores, Placements: [tile.SeatCount]int{1, 2, 3, 4}, Points: [tile.SeatCount]int{1}},
			want:      FinalPointsError{Points: 1},
		},
		{
			name:      "final scores off total",
			standings: play.Standings{Scores: [tile.SeatCount]int{25000}, Placements: [tile.SeatCount]int{1, 2, 3, 4}},
			want:      FinalScoresError{Found: 25000, Expected: 100000},
		},
		{
			name:      "valid standings",
			standings: play.Standings{Scores: scores, Placements: [tile.SeatCount]int{4, 3, 2, 1}},
		},
	} {
		t.Run(c.name, func(t *testing.T) {
			g.standings = play.Some(c.standings)

			if err := g.CheckInvariants(); !errors.Is(err, c.want) {
				t.Errorf("CheckInvariants(%+v) error = %v, want %v", c.standings, err, c.want)
			}
		})
	}
}

func isOwnershipError(err error) bool {
	_, ok := errors.AsType[OwnershipError](err)
	return ok
}

func TestCheckInvariants_WhenTheGameIsTheZeroValue_ShouldFindTheTilesOutOfPlace(t *testing.T) {
	var g Game

	err := g.CheckInvariants()
	if !errors.Is(err, wall.TileInTwoPlacesError{}) || !isOwnershipError(err) {
		t.Errorf("CheckInvariants error = %v, want an OwnershipError of tile 0 in two places", err)
	}
}
