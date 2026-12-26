package rules

import "github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"

// Tenhou4P returns the rules of tenhou.net's four-player hanchan with red fives.
func Tenhou4P() Ruleset {
	return Ruleset{
		StartingScore:         25000,
		TargetScore:           30000,
		WinningScoreThreshold: 30000,
		Tobi:                  TobiBelowZero,
		Agariyame:             true,
		Extension:             true,

		Uma:                         [tile.MaxSeats]int{20, 10, -10, -20},
		LeftoverRiichiSticksToFirst: true,
		SplitTiedPlaces:             false,
		RoundFinalPoints:            false,

		RiichiMinWall:     4,
		RiichiStickValue:  1000,
		ShakkinRiichi:     false,
		HonbaValue:        300,
		NotenPaymentTotal: 3000,

		AkaDora:                      tile.AkaDoraEnabled,
		KanDoraImmediateForClosedKan: true,
		KanDoraImmediateForOpenKan:   false,

		OpenTanyao:    true,
		DoubleYakuman: false,
		KazoeYakuman:  true,
		KiriageMangan: false,
		Renhou:        RenhouOff,

		FuForOpenPinfu:      true,
		FuForPinfuTsumo:     false,
		FuForDoubleWindPair: 4,

		Chi:  true,
		Nuki: false,

		Atamahane:               false,
		MultiRonSticksToNearest: true,
		PaoHonbaFromDiscarder:   false,
		NagashiMangan:           true,

		AbortKyuushuKyuuhai: true,
		AbortFourWinds:      true,
		AbortFourRiichi:     true,
		AbortFourKans:       true,
		AbortTripleRon:      true,
	}
}

func Tenhou3P() Ruleset {
	return Ruleset{
		StartingScore:         35000,
		TargetScore:           40000,
		WinningScoreThreshold: 40000,
		Tobi:                  TobiBelowZero,
		Agariyame:             true,
		Extension:             true,

		Uma:                         [tile.MaxSeats]int{20, 0, -20},
		LeftoverRiichiSticksToFirst: true,
		SplitTiedPlaces:             false,
		RoundFinalPoints:            false,

		RiichiMinWall:     3,
		RiichiStickValue:  1000,
		ShakkinRiichi:     false,
		HonbaValue:        200,
		NotenPaymentTotal: 2000,

		AkaDora:                      tile.AkaDoraEnabled,
		KanDoraImmediateForClosedKan: true,
		KanDoraImmediateForOpenKan:   false,

		OpenTanyao:    true,
		DoubleYakuman: false,
		KazoeYakuman:  true,
		KiriageMangan: false,
		Renhou:        RenhouOff,

		FuForOpenPinfu:      true,
		FuForPinfuTsumo:     false,
		FuForDoubleWindPair: 4,

		Chi:  false,
		Nuki: true,

		Atamahane:               false,
		MultiRonSticksToNearest: true,
		PaoHonbaFromDiscarder:   false,
		NagashiMangan:           true,

		AbortKyuushuKyuuhai: true,
		AbortFourWinds:      false,
		AbortFourRiichi:     false,
		AbortFourKans:       true,
		AbortTripleRon:      false,
	}
}
