package efficiency

import (
	"cmp"
	"slices"

	"github.com/MahjongRepository/ronin/backend/game_v2/engine/internal/shanten"
	"github.com/MahjongRepository/ronin/backend/game_v2/engine/play"
	"github.com/MahjongRepository/ronin/backend/game_v2/engine/tile"
)

const tilesPerSet = 3

type shantenFunc func(tile.Counts) (int, error)

func Analyze(hand []tile.Tile) (play.HandAnalysis, error) {
	counts, err := tile.CountsFromTiles(hand)
	if err != nil {
		return play.HandAnalysis{}, err
	}

	left := leftOf(counts)
	all, err := efficiencyOf(hand, counts, left, shanten.Lowest)
	if err != nil {
		return play.HandAnalysis{}, err
	}

	regular, err := efficiencyOf(hand, counts, left, shanten.Regular)
	if err != nil {
		return play.HandAnalysis{}, err
	}

	markIrregularOfRowsInKindOrder(&all, regular)
	sortRows(all.Discards)
	sortRows(regular.Discards)
	return play.HandAnalysis{Left: left, All: all, Regular: regular}, nil
}

func leftOf(counts tile.Counts) [tile.KindCount]uint8 {
	var left [tile.KindCount]uint8
	for kind, count := range counts.Array() {
		left[kind] = tile.CopiesPerKind - count
	}

	return left
}

func efficiencyOf(hand []tile.Tile, counts tile.Counts, left [tile.KindCount]uint8, shantenOf shantenFunc) (play.HandEfficiency, error) {
	handShanten, err := shantenOf(counts)
	if err != nil {
		return play.HandEfficiency{}, err
	}

	steps := newSecondSteps(left, shantenOf)
	if len(hand)%tilesPerSet == 1 {
		draws, err := acceptanceOf(counts, handShanten, left, steps.shanten)
		if err != nil || handShanten < 1 {
			return play.HandEfficiency{Shanten: handShanten, Draws: draws}, err
		}

		draws.SecondStep, err = steps.of(counts, handShanten, draws.Improving)
		return play.HandEfficiency{Shanten: handShanten, Draws: draws}, err
	}

	var discards []play.DiscardEfficiency
	for kind, count := range counts.Array() {
		if count == 0 {
			continue
		}

		rest, _ := counts.WithoutOne(tile.Kind(kind))
		rowShanten, err := steps.shanten(rest)
		if err != nil {
			return play.HandEfficiency{}, err
		}

		acceptance, err := acceptanceOf(rest, rowShanten, left, steps.shanten)
		if err != nil {
			return play.HandEfficiency{}, err
		}

		discards = append(discards, play.DiscardEfficiency{
			Discard:    discardTile(hand, tile.Kind(kind)),
			Shanten:    rowShanten,
			Acceptance: acceptance,
		})
	}

	if err := countBestRowsSecondSteps(discards, counts, steps); err != nil {
		return play.HandEfficiency{}, err
	}

	return play.HandEfficiency{Shanten: handShanten, Discards: discards}, nil
}

func countBestRowsSecondSteps(rows []play.DiscardEfficiency, counts tile.Counts, steps *secondSteps) error {
	best := slices.MinFunc(rows, func(a, b play.DiscardEfficiency) int { return cmp.Compare(a.Shanten, b.Shanten) }).Shanten
	if best < 1 {
		return nil
	}

	for i := range rows {
		row := &rows[i]
		if row.Shanten != best {
			continue
		}

		rest, _ := counts.WithoutOne(row.Discard.Kind())
		step, err := steps.of(rest, row.Shanten, row.Improving)
		if err != nil {
			return err
		}

		row.SecondStep = step
	}

	return nil
}

func acceptanceOf(counts tile.Counts, baseShanten int, left [tile.KindCount]uint8, shantenOf shantenFunc) (play.Acceptance, error) {
	var acceptance play.Acceptance
	for kind := range tile.Kind(tile.KindCount) {
		if left[kind] == 0 {
			continue
		}

		drawn, ok := counts.WithOne(kind)
		if !ok {
			continue
		}

		drawnShanten, err := shantenOf(drawn)
		if err != nil {
			return play.Acceptance{}, err
		}

		if drawnShanten < baseShanten {
			acceptance.Improving = acceptance.Improving.With(kind)
			acceptance.Tiles += int(left[kind])
		}
	}

	return acceptance, nil
}

func discardTile(hand []tile.Tile, kind tile.Kind) tile.Tile {
	holdsPlain := slices.ContainsFunc(hand, func(t tile.Tile) bool {
		return t.Kind() == kind && !t.IsRed()
	})
	if red, ok := tile.RedFive(kind); ok && !holdsPlain {
		return red
	}

	plain, _ := tile.NewTile(kind)
	return plain
}

func markIrregularOfRowsInKindOrder(all *play.HandEfficiency, regular play.HandEfficiency) {
	all.Draws.Irregular = irregularOf(all.Shanten, all.Draws, regular.Shanten, regular.Draws)
	for i := range all.Discards {
		row := &all.Discards[i]
		regularRow := regular.Discards[i]
		row.Irregular = irregularOf(row.Shanten, row.Acceptance, regularRow.Shanten, regularRow.Acceptance)
	}
}

func irregularOf(allShanten int, all play.Acceptance, regularShanten int, regular play.Acceptance) tile.Kinds {
	if regularShanten > allShanten {
		return all.Improving
	}

	return all.Improving.Difference(regular.Improving)
}

func sortRows(rows []play.DiscardEfficiency) {
	slices.SortFunc(rows, func(a, b play.DiscardEfficiency) int {
		return cmp.Or(
			cmp.Compare(a.Shanten, b.Shanten),
			cmp.Compare(b.Tiles, a.Tiles),
			cmp.Compare(b.Improving.Len(), a.Improving.Len()),
			cmp.Compare(a.Discard.Kind(), b.Discard.Kind()),
		)
	})
}
