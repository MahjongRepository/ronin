package tile

import "iter"

const MaxSeats = 4

// Seat is an absolute seat, 0 to 3, counted counter-clockwise: the seat after seat n in turn
// order is n + 1, wrapping to 0. Its zero value is seat 0.
type Seat struct {
	n uint8
}

// NewSeat returns seat n; false when n is not 0 to 3.
func NewSeat(n int) (Seat, bool) {
	if n < 0 || n >= MaxSeats {
		return Seat{}, false
	}

	return Seat{n: uint8(n)}, true
}

// Index returns the seat number, an index into per-seat arrays.
func (s Seat) Index() int {
	return int(s.n)
}

type Table uint8

const (
	FourPlayer Table = iota
	ThreePlayer
)

func (t Table) SeatCount() int {
	switch t {
	case FourPlayer:
		return MaxSeats
	case ThreePlayer:
		return MaxSeats - 1
	default:
		panic("tile: unknown table")
	}
}

func (t Table) Kinds() Kinds {
	switch t {
	case FourPlayer:
		return allKinds()
	case ThreePlayer:
		return sanmaKinds()
	default:
		panic("tile: unknown table")
	}
}

func (t Table) OpponentCount() int {
	return t.SeatCount() - 1
}

func (t Table) Seats() iter.Seq[Seat] {
	return func(yield func(Seat) bool) {
		for n := range t.SeatCount() {
			if !yield(Seat{n: uint8(n)}) {
				return
			}
		}
	}
}

// Next returns the seat that plays after s (shimocha).
func (t Table) Next(s Seat) Seat {
	if s.Index()+1 == t.SeatCount() {
		return Seat{}
	}

	return Seat{n: s.n + 1}
}

// Kamicha returns the seat that plays before s, whose discards s may chi.
func (t Table) Kamicha(s Seat) Seat {
	if s.n == 0 {
		return Seat{n: uint8(t.SeatCount() - 1)}
	}

	return Seat{n: s.n - 1}
}

func (t Table) Distance(s, from Seat) int {
	distance := s.Index() - from.Index()
	if distance < 0 {
		distance += t.SeatCount()
	}

	return distance
}

// Wind returns s's wind in a round dealer deals: East for the dealer, then South, West and North
// in turn order.
func (t Table) Wind(s, dealer Seat) Wind {
	return Wind(t.Distance(s, dealer))
}
