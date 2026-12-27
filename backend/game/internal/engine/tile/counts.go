package tile

import (
	"slices"
	"strconv"
)

// Counts holds how many tiles of each kind a group of tiles holds, at most four of each. Red fives
// count as their kind.
type Counts struct {
	counts [KindCount]uint8
}

// CountsFromTiles counts the tiles of each kind; a TooManyCopiesError for the lowest kind with
// more than four tiles.
func CountsFromTiles(tiles []Tile) (Counts, error) {
	var counts Counts
	for _, t := range tiles {
		kind := t.Kind()
		counts.counts[kind]++
		if counts.counts[kind] > CopiesPerKind {
			return Counts{}, tooManyCopies(tallyTiles(tiles))
		}
	}

	return counts, nil
}

// CountsFromArray takes counts indexed by kind; a TooManyCopiesError for the lowest kind with more
// than four tiles.
func CountsFromArray(counts [KindCount]uint8) (Counts, error) {
	for kind, count := range counts {
		if count > CopiesPerKind {
			return Counts{}, TooManyCopiesError{Kind: Kind(kind)}
		}
	}

	return Counts{counts: counts}, nil
}

func tallyTiles(tiles []Tile) [KindCount]int {
	var tally [KindCount]int
	for _, t := range tiles {
		tally[t.Kind()]++
	}

	return tally
}

func tooManyCopies(tally [KindCount]int) TooManyCopiesError {
	lowest := slices.IndexFunc(tally[:], func(count int) bool { return count > CopiesPerKind })
	return TooManyCopiesError{Kind: Kind(lowest)}
}

// Count returns how many tiles of t's kind there are, a red five counting as its kind.
func (c Counts) Count(t Tile) int {
	return int(c.counts[t.Kind()])
}

// Array returns the counts indexed by kind.
func (c Counts) Array() [KindCount]uint8 {
	return c.counts
}

// TooManyCopiesError reports more than four tiles of one kind.
type TooManyCopiesError struct {
	Kind Kind
}

func (e TooManyCopiesError) Error() string {
	return "kind " + strconv.Itoa(int(e.Kind)) + " has more than 4 tiles"
}

type UnusedKindError struct {
	Kind Kind
}

func (e UnusedKindError) Error() string {
	return "kind " + strconv.Itoa(int(e.Kind)) + " is not played with at this table"
}

// WithoutOne returns c with one tile of kind taken out, and false when c holds none of kind or kind
// is past the last kind.
func (c Counts) WithoutOne(kind Kind) (Counts, bool) {
	if int(kind) >= KindCount || c.counts[kind] == 0 {
		return c, false
	}

	c.counts[kind]--
	return c, true
}

func (c Counts) WithOne(kind Kind) (Counts, bool) {
	if int(kind) >= KindCount || c.counts[kind] >= CopiesPerKind {
		return c, false
	}

	c.counts[kind]++
	return c, true
}
