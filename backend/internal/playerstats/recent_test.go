package playerstats

import (
	"strings"
	"testing"

	"github.com/google/go-cmp/cmp"
)

func gameInPlace(place int) Stats {
	var game Stats
	game.Places[place-1] = 1
	return game
}

func TestRecentPlaces_WhenStored_ShouldKeepEachKindAndPlaceInItsPersistedLetter(t *testing.T) {
	const stored = "adehilmpqt"
	want := []RecentGame{
		{People, 1},
		{People, 4},
		{HardBots, 1},
		{HardBots, 4},
		{MediumBots, 1},
		{MediumBots, 4},
		{EasyBots, 1},
		{EasyBots, 4},
		{MixedOpponents, 1},
		{MixedOpponents, 4},
	}

	got, err := RecentPlaces(stored).Games()
	if diff := cmp.Diff(want, got); err != nil || diff != "" {
		t.Errorf("Games() of %s, %v (-want +got):\n%s", stored, err, diff)
	}

	var written RecentPlaces
	for _, game := range want {
		written = written.Add(game.Opponents, gameInPlace(game.Place))
	}
	if written != stored {
		t.Errorf("the games as stored = %s, want %s", written, stored)
	}

	if _, err = RecentPlaces("au").Games(); err == nil {
		t.Error("Games() of an unknown letter gave no error")
	}
}

func TestRecentPlaces_WhenAKindHasMoreThanItKeeps_ShouldDropOnlyThatKindsOldestGame(t *testing.T) {
	places := RecentPlaces("").Add(HardBots, gameInPlace(2)).Add(People, gameInPlace(4))
	for range RecentGamesPerKind {
		places = places.Add(People, gameInPlace(1))
	}

	if want := RecentPlaces("f" + strings.Repeat("a", RecentGamesPerKind)); places != want {
		t.Errorf("places = %s, want %s", places, want)
	}
}
