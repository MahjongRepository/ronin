package ranks

type Rank uint8

const (
	Kyu2 Rank = iota
	Kyu1
	Dan1
	Dan2
	Dan3
	Dan4
	Dan5
	Dan6
	Dan7
)

const lastsInARowToDrop = 3

var rules = [...]struct {
	code       string
	needed     int
	start      int
	thirdPays  int
	lastCosts  int
	mediumBots int
}{
	Kyu2: {code: "2k", needed: 100, start: 0, thirdPays: 50, lastCosts: 0, mediumBots: 0},
	Kyu1: {code: "1k", needed: 300, start: 0, thirdPays: 50, lastCosts: 0, mediumBots: 0},
	Dan1: {code: "1d", needed: 400, start: 200, thirdPays: 0, lastCosts: 100, mediumBots: 1},
	Dan2: {code: "2d", needed: 500, start: 250, thirdPays: 0, lastCosts: 100, mediumBots: 2},
	Dan3: {code: "3d", needed: 600, start: 300, thirdPays: 0, lastCosts: 100, mediumBots: 3},
	Dan4: {code: "4d", needed: 800, start: 400, thirdPays: 0, lastCosts: 200, mediumBots: 3},
	Dan5: {code: "5d", needed: 1000, start: 500, thirdPays: 0, lastCosts: 200, mediumBots: 3},
	Dan6: {code: "6d", needed: 1200, start: 600, thirdPays: 0, lastCosts: 200, mediumBots: 3},
	Dan7: {code: "7d", start: 700, thirdPays: 0, lastCosts: 200, mediumBots: 3},
}

func ByCode(code string) (rank Rank, isKnown bool) {
	for i, rule := range rules {
		if rule.code == code {
			return Rank(i), true
		}
	}

	return Kyu2, false
}

func (r Rank) Code() string {
	return rules[r].code
}

func (r Rank) Needed() (needed int, hasNext bool) {
	return rules[r].needed, r != Dan7
}

type Game struct {
	Seats  int
	Tonpuu bool
}

func Schedule(rank Rank, game Game) []int {
	rule := rules[rank]
	points := []int{200, 100}
	if game.Seats == 4 {
		points = append(points, rule.thirdPays)
	}

	points = append(points, -rule.lastCosts)

	if game.Tonpuu {
		for i := range points {
			points[i] /= 2
		}
	}

	return points
}

type Progress struct {
	Rank        Rank
	Points      int
	LastsInARow int
}

type Change string

const (
	Unchanged Change = ""
	Up        Change = "up"
	Down      Change = "down"
)

type Outcome struct {
	After  Progress
	Change Change
}

func (p Progress) Settle(place int, game Game) Outcome {
	after := Progress{Rank: p.Rank, Points: max(p.Points+Schedule(p.Rank, game)[place-1], 0)}

	if place == game.Seats {
		after.LastsInARow = p.LastsInARow + 1
		if p.Rank >= Dan1 && p.Points == 0 && after.LastsInARow >= lastsInARowToDrop {
			return Outcome{After: entering(p.Rank - 1), Change: Down}
		}

		return Outcome{After: after}
	}

	needed, hasNext := p.Rank.Needed()
	if hasNext && after.Points >= needed {
		return Outcome{After: entering(p.Rank + 1), Change: Up}
	}

	return Outcome{After: after}
}

func entering(rank Rank) Progress {
	return Progress{Rank: rank, Points: rules[rank].start}
}

func (p Progress) Outcomes(game Game) []Outcome {
	outcomes := make([]Outcome, game.Seats)
	for i := range outcomes {
		outcomes[i] = p.Settle(i+1, game)
	}

	return outcomes
}

type Mix struct {
	Medium int
	Easy   int
}

func MixFor(lowest Rank, emptySeats int) Mix {
	medium := min(rules[lowest].mediumBots, emptySeats)
	return Mix{Medium: medium, Easy: emptySeats - medium}
}
