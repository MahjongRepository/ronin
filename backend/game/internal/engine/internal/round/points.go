package round

import (
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
)

// Points is the table's points ledger: each seat's score and the riichi sticks on the table. It
// is a value; its zero value is every score at 0 with no stick.
type Points struct {
	scores       [tile.MaxSeats]int
	riichiSticks int
	stickValue   int
}

// NewPoints returns the ledger of scores with riichiSticks on the table, each stick worth
// stickValue points.
func NewPoints(scores [tile.MaxSeats]int, riichiSticks, stickValue int) Points {
	return Points{scores: scores, riichiSticks: riichiSticks, stickValue: stickValue}
}

// Score returns the score of seat.
func (p Points) Score(seat tile.Seat) int {
	return p.scores[seat.Index()]
}

// Scores returns every score, by seat.
func (p Points) Scores() [tile.MaxSeats]int {
	return p.scores
}

// RiichiSticks returns the riichi sticks on the table.
func (p Points) RiichiSticks() int {
	return p.riichiSticks
}

// Total returns the points of the scores and the riichi sticks together.
func (p Points) Total(table tile.Table) int {
	total := p.riichiSticks * p.stickValue
	for seat := range table.Seats() {
		total += p.Score(seat)
	}

	return total
}

func (p *Points) depositRiichi(seat tile.Seat) play.Emitted {
	p.scores[seat.Index()] -= p.stickValue
	p.riichiSticks++
	return toAll(play.RiichiDeposited{Seat: seat, Score: p.Score(seat), RiichiSticks: p.riichiSticks})
}

// ApplyChanges adds changes to the scores, by seat.
func (p *Points) ApplyChanges(changes [tile.MaxSeats]int) {
	for seat, change := range changes {
		p.scores[seat] += change
	}
}

// ClearSticks takes the riichi sticks off the table, as a win does once its payments hold them.
func (p *Points) ClearSticks() {
	p.riichiSticks = 0
}

// SetFinal puts in the final scores, the riichi sticks already in them.
func (p *Points) SetFinal(scores [tile.MaxSeats]int) {
	p.scores = scores
	p.riichiSticks = 0
}
