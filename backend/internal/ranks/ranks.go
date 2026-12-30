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
	start      int
	line       int
	thirdPays  int
	lastCosts  int
	mediumBots int
}{
	Kyu2: {code: "2k", start: 0, line: 0, thirdPays: 50, lastCosts: 0, mediumBots: 0},
	Kyu1: {code: "1k", start: 100, line: 100, thirdPays: 50, lastCosts: 0, mediumBots: 0},
	Dan1: {code: "1d", start: 400, line: 100, thirdPays: 0, lastCosts: 100, mediumBots: 1},
	Dan2: {code: "2d", start: 700, line: 400, thirdPays: 0, lastCosts: 100, mediumBots: 2},
	Dan3: {code: "3d", start: 1000, line: 700, thirdPays: 0, lastCosts: 100, mediumBots: 3},
	Dan4: {code: "4d", start: 1300, line: 1000, thirdPays: 0, lastCosts: 200, mediumBots: 3},
	Dan5: {code: "5d", start: 1600, line: 1300, thirdPays: 0, lastCosts: 200, mediumBots: 3},
	Dan6: {code: "6d", start: 1900, line: 1600, thirdPays: 0, lastCosts: 200, mediumBots: 3},
	Dan7: {code: "7d", start: 2200, line: 1900, thirdPays: 0, lastCosts: 200, mediumBots: 3},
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

func (r Rank) Start() int {
	return rules[r].start
}

func (r Rank) Line() int {
	return rules[r].line
}

func (r Rank) Next() (next Rank, hasNext bool) {
	if r == Dan7 {
		return r, false
	}

	return r + 1, true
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
	Total       int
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
	line := p.Rank.Line()
	after := Progress{Rank: p.Rank, Total: max(p.Total+Schedule(p.Rank, game)[place-1], line)}

	if place == game.Seats {
		after.LastsInARow = p.LastsInARow + 1
		if p.Rank >= Dan1 && p.Total == line && after.LastsInARow >= lastsInARowToDrop {
			return Outcome{After: Progress{Rank: p.Rank - 1, Total: p.Total}, Change: Down}
		}

		return Outcome{After: after}
	}

	next, hasNext := p.Rank.Next()
	if hasNext && after.Total >= next.Start() {
		after.Rank = next
		return Outcome{After: after, Change: Up}
	}

	return Outcome{After: after}
}

func (p Progress) Outcomes(game Game) []Outcome {
	outcomes := make([]Outcome, game.Seats)
	for i := range outcomes {
		outcomes[i] = p.Settle(i+1, game)
	}

	return outcomes
}

type NextStep struct {
	Rank             Rank
	Missing          int
	WorstPlaceOrZero int
	FirstPays        int
}

func (p Progress) NextStep(game Game) (step NextStep, hasNext bool) {
	next, hasNext := p.Rank.Next()
	if !hasNext {
		return NextStep{}, false
	}

	step = NextStep{Rank: next, Missing: next.Start() - p.Total, FirstPays: Schedule(p.Rank, game)[0]}
	for i, outcome := range p.Outcomes(game) {
		if outcome.Change == Up {
			step.WorstPlaceOrZero = i + 1
		}
	}

	return step, true
}

type Mix struct {
	Medium int
	Easy   int
}

func MixFor(lowest Rank, emptySeats int) Mix {
	medium := min(rules[lowest].mediumBots, emptySeats)
	return Mix{Medium: medium, Easy: emptySeats - medium}
}
