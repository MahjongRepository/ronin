package offer

import (
	"slices"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine/internal/hand"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/internal/score"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
)

// NoYakuWaits returns the waits seen's hand, its draw left out, has no yaku on by an ordinary ron: none in
// riichi, and no yaku of the moment counted (houtei, chankan, renhou).
func NoYakuWaits(seen play.SeatRecord) tile.Kinds {
	if seen.Phase != play.PhasePlaying || declaredRiichi(seen) {
		return tile.Kinds{}
	}

	held := seen.Hand
	if seen.Drawn.OK {
		held = without(held, seen.Drawn.Value)
	}

	return noYakuWaits(held, seen)
}

// NoYakuDiscards returns, by kind, the discards that leave seen's hand waits NoYakuWaits would name.
func NoYakuDiscards(seen play.SeatRecord) []play.NoYakuDiscard {
	if seen.Phase != play.PhasePlaying || declaredRiichi(seen) {
		return nil
	}

	melded := countsOfDistinctIDs(meldedTiles(seen.Players[seen.Seat.Index()].Melds))
	var discards []play.NoYakuDiscard
	for kind := range hand.TenpaiDiscards(countsOfDistinctIDs(seen.Hand), melded).All() {
		position := slices.IndexFunc(seen.Hand, func(id tile.TileID) bool { return id.Kind() == kind })
		waits := noYakuWaits(without(seen.Hand, seen.Hand[position]), seen)
		if !waits.IsEmpty() {
			discards = append(discards, play.NoYakuDiscard{Discard: kind, Waits: waits})
		}
	}

	return discards
}

func noYakuWaits(held []tile.TileID, seen play.SeatRecord) tile.Kinds {
	melds := seen.Players[seen.Seat.Index()].Melds
	own := append(meldedTiles(melds), held...)
	scoring := Scoring{
		Ruleset: seen.Ruleset,
		Situation: BaseSituation(
			score.WinRon, seen.Ruleset.Table().Wind(seen.Seat, seen.Header.Dealer), seen.Header.Wind,
			play.Option[play.Riichi]{},
		),
		Melds: melds,
	}

	waits := hand.Waits(countsOfDistinctIDs(held), countsOfDistinctIDs(meldedTiles(melds)))
	for kind := range waits.All() {
		if _, scores := OfferedValue(held, copyNotIn(own, kind), scoring); scores {
			waits = waits.Without(kind)
		}
	}

	return waits
}

func declaredRiichi(seen play.SeatRecord) bool {
	return slices.ContainsFunc(seen.Players[seen.Seat.Index()].River, func(discard play.RiverTile) bool { return discard.Riichi })
}

func without(held []tile.TileID, gone tile.TileID) []tile.TileID {
	return slices.DeleteFunc(slices.Clone(held), func(id tile.TileID) bool { return id == gone })
}

func copyNotIn(own []tile.TileID, kind tile.Kind) tile.TileID {
	var free tile.TileID
	for offset := range tile.CopiesPerKind {
		id, _ := tile.NewTileID(int(kind)*tile.CopiesPerKind + offset)
		if !slices.Contains(own, id) {
			free = id
		}
	}

	return free
}
