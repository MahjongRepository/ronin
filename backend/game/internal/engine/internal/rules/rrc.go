package rules

import "github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"

// RRC4P returns the Russian riichi community's rules (Регламент RRC, version 2.0 of 4 July 2026) with
// no tournament variation.
func RRC4P() Ruleset {
	return Ruleset{
		StartingScore:         30000,
		TargetScore:           30000,
		WinningScoreThreshold: 30000,
		Tobi:                  TobiOff,
		Agariyame:             false,
		WestRound:             false,

		Uma:                         [tile.MaxSeats]int{30, 10, -10, -30},
		LeftoverRiichiSticksToFirst: true,
		SplitTiedPlaces:             true,
		RoundFinalPoints:            false,

		RiichiMinWall:     4,
		RiichiStickValue:  1000,
		ShakkinRiichi:     true,
		HonbaValue:        300,
		NotenPaymentTotal: 3000,

		AkaDora:                      tile.AkaDoraEnabled,
		KanDoraImmediateForClosedKan: true,
		KanDoraImmediateForOpenKan:   true,

		OpenTanyao:    true,
		DoubleYakuman: false,
		KazoeYakuman:  true,
		KiriageMangan: false,
		Renhou:        RenhouMangan,

		FuForOpenPinfu:      true,
		FuForPinfuTsumo:     false,
		FuForDoubleWindPair: 4,

		Chi:  true,
		Nuki: false,

		Atamahane:               false,
		MultiRonSticksToNearest: false,
		PaoHonbaFromDiscarder:   true,
		NagashiMangan:           false,

		AbortKyuushuKyuuhai: false,
		AbortFourWinds:      false,
		AbortFourRiichi:     false,
		AbortFourKans:       false,
		AbortTripleRon:      false,
	}
}

// RRC3P returns the RRC rules at a three-player table. The regulations have none: the start and uma
// are those of Pantheon's sanma preset, and the target equals the start so that there is no oka.
func RRC3P() Ruleset {
	return Ruleset{
		StartingScore:         35000,
		TargetScore:           35000,
		WinningScoreThreshold: 35000,
		Tobi:                  TobiOff,
		Agariyame:             false,
		WestRound:             false,

		Uma:                         [tile.MaxSeats]int{15, 0, -15},
		LeftoverRiichiSticksToFirst: true,
		SplitTiedPlaces:             true,
		RoundFinalPoints:            false,

		RiichiMinWall:     3,
		RiichiStickValue:  1000,
		ShakkinRiichi:     true,
		HonbaValue:        200,
		NotenPaymentTotal: 3000,

		AkaDora:                      tile.AkaDoraEnabled,
		KanDoraImmediateForClosedKan: true,
		KanDoraImmediateForOpenKan:   true,

		OpenTanyao:    true,
		DoubleYakuman: false,
		KazoeYakuman:  true,
		KiriageMangan: false,
		Renhou:        RenhouMangan,

		FuForOpenPinfu:      true,
		FuForPinfuTsumo:     false,
		FuForDoubleWindPair: 4,

		Chi:  false,
		Nuki: true,

		Atamahane:               false,
		MultiRonSticksToNearest: false,
		PaoHonbaFromDiscarder:   true,
		NagashiMangan:           false,

		AbortKyuushuKyuuhai: false,
		AbortFourWinds:      false,
		AbortFourRiichi:     false,
		AbortFourKans:       false,
		AbortTripleRon:      false,
	}
}
