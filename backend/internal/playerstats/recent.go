package playerstats

import (
	"fmt"
	"slices"
	"strings"
)

const RecentGamesPerKind = 50

const (
	placeSlots     = 4
	firstPlaceCode = 'a'
)

// opponentSlots gives each kind its codes in the stored places. Rows already hold these slots, so a new
// kind goes at the end and none is ever moved or removed.
func opponentSlots() [5]Opponents {
	return [...]Opponents{People, HardBots, MediumBots, EasyBots, MixedOpponents}
}

// RecentPlaces is a player's latest games of a type as the database holds them, oldest first: one letter
// for a game's opponents and place, so the latest games of every kind also hold the latest of all.
type RecentPlaces string

type RecentGame struct {
	Opponents Opponents
	Place     int
}

// Add appends a game and drops the oldest one of its kind past RecentGamesPerKind. Stats without a place, which
// no completed game has, add nothing.
func (r RecentPlaces) Add(opponents Opponents, game Stats) RecentPlaces {
	slot := slices.Index(game.Places[:], 1)
	kinds := opponentSlots()
	kind := slices.Index(kinds[:], opponents)
	if slot < 0 || kind < 0 {
		return r
	}

	first := rune(firstPlaceCode + kind*placeSlots)
	isSameKind := func(code rune) bool { return code >= first && code < first+placeSlots }
	added := string(r) + string(first+rune(slot))
	kept := 0
	for _, code := range added {
		if isSameKind(code) {
			kept++
		}
	}

	if kept > RecentGamesPerKind {
		oldest := strings.IndexFunc(added, isSameKind)
		added = added[:oldest] + added[oldest+1:]
	}

	return RecentPlaces(added)
}

// Games reads the stored letters, oldest game first.
func (r RecentPlaces) Games() ([]RecentGame, error) {
	kinds := opponentSlots()
	games := make([]RecentGame, 0, len(r))
	for _, code := range string(r) {
		at := int(code - firstPlaceCode)
		if at < 0 || at >= len(kinds)*placeSlots {
			return nil, fmt.Errorf("stored places hold the unknown code %q", code)
		}

		games = append(games, RecentGame{Opponents: kinds[at/placeSlots], Place: at%placeSlots + 1})
	}

	return games, nil
}
