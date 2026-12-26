package rules

import (
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
)

func varied(settings Ruleset, variations play.Variations) Ruleset {
	if score, ok := variations.StartingScore(); ok {
		settings.TargetScore += score - settings.StartingScore
		settings.StartingScore = score
		settings.WinningScoreThreshold = max(settings.WinningScoreThreshold, score)
	}

	if variations.Has(play.VariationNoOka) {
		settings.TargetScore = settings.StartingScore
	}

	if variations.Has(play.VariationWideUma) {
		settings.Uma = [tile.MaxSeats]int{30, 10, -10, -30}
	}

	if variations.Has(play.VariationNoTobi) {
		settings.Tobi = TobiOff
		settings.ShakkinRiichi = true
	}

	if variations.Has(play.VariationNoAgariyame) {
		settings.Agariyame = false
	}

	if variations.Has(play.VariationNoExtension) {
		settings.Extension = false
	}

	if variations.Has(play.VariationSplitTies) {
		settings.SplitTiedPlaces = true
	}

	if variations.Has(play.VariationSingleYakuman) {
		settings.DoubleYakuman = false
	}

	if variations.Has(play.VariationTripleRonAborts) {
		settings.AbortTripleRon = true
	}

	return settings
}
