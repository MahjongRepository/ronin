package rules

import "github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"

func Sanma() Ruleset {
	sanma := Tenhou()
	sanma.StartingScore = 35000
	sanma.TargetScore = 40000
	sanma.WinningScoreThreshold = 40000
	sanma.Uma = [tile.MaxSeats]int{20, 0, -20}
	sanma.RiichiMinWall = 3
	sanma.HonbaValue = 200
	sanma.NotenPaymentTotal = 2000
	sanma.Chi = false
	sanma.Nuki = true
	sanma.AbortFourWinds = false
	sanma.AbortFourRiichi = false
	sanma.AbortTripleRon = false
	return sanma
}
