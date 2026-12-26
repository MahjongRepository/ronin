package achievements

type Slot int

const (
	SlotTonpuuGames Slot = iota
	SlotHanchanGames
	SlotFourPlayerFirst
	SlotFourPlayerSecond
	SlotFourPlayerThird
	SlotFourPlayerFourth
	SlotSanmaFirst
	SlotSanmaSecond
	SlotSanmaThird
	SlotFirstFromEast
	SlotFirstFromSouth
	SlotFirstFromWest
	SlotFirstFromNorth
	SlotFinishedAtZero
	SlotRon
	SlotTsumo
	SlotMangan
	SlotHaneman
	SlotBaiman
	SlotSanbaiman
	SlotYakumanHands
	SlotNagashiMangan
	SlotEastHand
	SlotSouthHand
	SlotWestHand
	SlotNorthHand
	SlotAnySeatWind
	SlotAnyRoundWind
	SlotMenzenTsumo
	SlotRiichi
	SlotIppatsu
	SlotChankan
	SlotRinshan
	SlotHaitei
	SlotHoutei
	SlotDoubleRiichi
	SlotPinfu
	SlotTanyao
	SlotIipeikou
	SlotHaku
	SlotHatsu
	SlotChun
	SlotSanshokuDoujun
	SlotIttsu
	SlotChanta
	SlotHonroutou
	SlotToitoi
	SlotSanankou
	SlotSankantsu
	SlotSanshokuDoukou
	SlotChiitoitsu
	SlotShousangen
	SlotHonitsu
	SlotJunchan
	SlotRyanpeikou
	SlotChinitsu
	SlotDora
	SlotAkaDora
	SlotUraDora
	SlotNorthDora
	SlotKokushi
	SlotChuuren
	SlotSuuankou
	SlotDaisangen
	SlotShousuushii
	SlotRyuuiisou
	SlotSuukantsu
	SlotTsuuiisou
	SlotChinroutou
	SlotDaisuushii
	SlotKokushiThirteenWait
	SlotSuuankouTanki
	SlotJunseiChuuren
	SlotTenhou
	SlotChiihou
	SlotKazoeYakuman
	SlotFourPlayerFirstStreak
	SlotFourPlayerFirstStreakBest
	SlotFourPlayerSecondOrBetterStreak
	SlotFourPlayerSecondOrBetterStreakBest
	SlotFourPlayerThirdOrBetterStreak
	SlotFourPlayerThirdOrBetterStreakBest
	SlotSanmaFirstStreak
	SlotSanmaFirstStreakBest
	SlotSanmaSecondOrBetterStreak
	SlotSanmaSecondOrBetterStreakBest
	SlotDamaten
	SlotHanchanWithoutDealIn
	SlotYakumanDealIns
	SlotFourPlayerBestScore
	SlotCount
)

type Progress [SlotCount]int

type Game struct {
	Counts [SlotCount]int
	Sanma  bool
	Place  int
	Score  int
}

func (p Progress) Add(game Game) Progress {
	for slot, count := range game.Counts {
		p[slot] += count
	}

	seats, first, streaks := 4, SlotFourPlayerFirst, SlotFourPlayerFirstStreak
	if game.Sanma {
		seats, first, streaks = 3, SlotSanmaFirst, SlotSanmaFirstStreak
	}

	p[first+Slot(game.Place-1)]++

	if !game.Sanma {
		p[SlotFourPlayerBestScore] = max(p[SlotFourPlayerBestScore], game.Score)
	}

	for worstPlace := 1; worstPlace < seats; worstPlace++ {
		current := streaks + Slot(2*(worstPlace-1))
		best := current + 1

		if game.Place <= worstPlace {
			p[current]++
			p[best] = max(p[best], p[current])
		} else {
			p[current] = 0
		}
	}

	return p
}
