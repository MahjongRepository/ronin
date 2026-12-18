package efficiency

import (
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
)

type secondSteps struct {
	left      [tile.KindCount]uint8
	shantenOf shantenFunc
	shantens  map[tile.Counts]int
	improving map[tile.Counts]tile.Kinds
}

func newSecondSteps(left [tile.KindCount]uint8, shantenOf shantenFunc) *secondSteps {
	return &secondSteps{
		left:      left,
		shantenOf: shantenOf,
		shantens:  make(map[tile.Counts]int),
		improving: make(map[tile.Counts]tile.Kinds),
	}
}

func (s *secondSteps) shanten(counts tile.Counts) (int, error) {
	if known, ok := s.shantens[counts]; ok {
		return known, nil
	}

	found, err := s.shantenOf(counts)
	if err != nil {
		return 0, err
	}

	s.shantens[counts] = found
	return found, nil
}

func (s *secondSteps) improvingOf(counts tile.Counts, baseShanten int) (tile.Kinds, error) {
	if known, ok := s.improving[counts]; ok {
		return known, nil
	}

	acceptance, err := acceptanceOf(counts, baseShanten, s.left, s.shanten)
	if err != nil {
		return tile.Kinds{}, err
	}

	s.improving[counts] = acceptance.Improving
	return acceptance.Improving, nil
}

func (s *secondSteps) of(rest tile.Counts, restShanten int, improving tile.Kinds) (play.SecondStep, error) {
	total := 0
	for drawnKind := range improving.All() {
		drawn, _ := rest.WithOne(drawnKind)
		leftAfterDraw := s.left
		leftAfterDraw[drawnKind]--

		best, err := s.bestDiscardTiles(drawn, restShanten-1, leftAfterDraw)
		if err != nil {
			return play.SecondStep{}, err
		}

		total += int(s.left[drawnKind]) * best
	}

	return play.SecondStep{Tiles: total, Counted: true}, nil
}

func (s *secondSteps) bestDiscardTiles(drawn tile.Counts, targetShanten int, left [tile.KindCount]uint8) (int, error) {
	best := 0
	for kind, count := range drawn.Array() {
		if count == 0 {
			continue
		}

		after, _ := drawn.WithoutOne(tile.Kind(kind))
		afterShanten, err := s.shanten(after)
		if err != nil {
			return 0, err
		}

		if afterShanten != targetShanten {
			continue
		}

		kinds, err := s.improvingOf(after, afterShanten)
		if err != nil {
			return 0, err
		}

		best = max(best, tilesLeftOf(kinds, left))
	}

	return best, nil
}

func tilesLeftOf(kinds tile.Kinds, left [tile.KindCount]uint8) int {
	total := 0
	for kind := range kinds.All() {
		total += int(left[kind])
	}

	return total
}
