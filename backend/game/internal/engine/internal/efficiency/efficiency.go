package efficiency

import (
	"cmp"
	"slices"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine/internal/shanten"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
)

const tilesPerSet = 3

type shantenFunc func(tile.Counts) (int, error)

func Analyze(hand []tile.Tile, table tile.Table) (play.HandAnalysis, error) {
	kinds := table.Kinds()
	for _, held := range hand {
		if !kinds.Contains(held.Kind()) {
			return play.HandAnalysis{}, tile.UnusedKindError{Kind: held.Kind()}
		}
	}

	counts, err := tile.CountsFromTiles(hand)
	if err != nil {
		return play.HandAnalysis{}, err
	}

	left := leftOf(counts, kinds)
	lowest, regularOnly := shantenFuncsOf(table)
	all, err := efficiencyOf(hand, counts, left, lowest)
	if err != nil {
		return play.HandAnalysis{}, err
	}

	regular, err := efficiencyOf(hand, counts, left, regularOnly)
	if err != nil {
		return play.HandAnalysis{}, err
	}

	sortRows(all.Discards)
	sortRows(regular.Discards)
	return play.HandAnalysis{Left: left, All: all, Regular: regular}, nil
}

func shantenFuncsOf(table tile.Table) (lowest, regular shantenFunc) {
	switch table {
	case tile.FourPlayer:
		return shanten.Lowest, shanten.Regular
	case tile.ThreePlayer:
		return shanten.SanmaLowest, shanten.SanmaRegular
	default:
		panic("efficiency: unknown table")
	}
}

func leftOf(counts tile.Counts, kinds tile.Kinds) [tile.KindCount]uint8 {
	var left [tile.KindCount]uint8
	held := counts.Array()
	for kind := range kinds.All() {
		left[kind] = tile.CopiesPerKind - held[kind]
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

	if err := countSecondSteps(discards, counts, steps); err != nil {
		return play.HandEfficiency{}, err
	}

	return play.HandEfficiency{Shanten: handShanten, Discards: discards}, nil
}

func countSecondSteps(rows []play.DiscardEfficiency, counts tile.Counts, steps *secondSteps) error {
	for i := range rows {
		row := &rows[i]
		if row.Shanten < 1 {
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

func sortRows(rows []play.DiscardEfficiency) {
	slices.SortFunc(rows, func(a, b play.DiscardEfficiency) int {
		return cmp.Or(
			cmp.Compare(a.Shanten, b.Shanten),
			cmp.Compare(b.Tiles, a.Tiles),
			cmp.Compare(b.SecondStep.Tiles, a.SecondStep.Tiles),
			cmp.Compare(b.Improving.Len(), a.Improving.Len()),
			cmp.Compare(a.Discard.Kind(), b.Discard.Kind()),
		)
	})
}
