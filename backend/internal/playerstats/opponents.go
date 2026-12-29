package playerstats

// Opponents is the kind of opponents a player had in a game. A bot level's own name is the kind of a
// table where every opponent is a bot of that level.
type Opponents string

const (
	People         Opponents = "people"
	HardBots       Opponents = "hard"
	MediumBots     Opponents = "medium"
	EasyBots       Opponents = "easy"
	MixedOpponents Opponents = "mixed"
)

// OpponentsOf tells what the player at a seat met, from the kind of the player at every seat: the one
// kind all the others share, or MixedOpponents.
func OpponentsOf(seats []Opponents, seat int) Opponents {
	var met Opponents
	for other, kind := range seats {
		switch {
		case other == seat:
		case met == "":
			met = kind
		case met != kind:
			return MixedOpponents
		}
	}

	return met
}
