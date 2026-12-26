package achievements

type Tier string

const (
	Bronze Tier = "bronze"
	Silver Tier = "silver"
	Gold   Tier = "gold"
)

type Grade struct {
	ID     int
	Target int
	Tier   Tier
}

type Series struct {
	Grades []Grade
	rule   rule
}

func (s Series) ID() int {
	return s.Grades[0].ID
}

type Single struct {
	ID     int
	Target int
	Tier   Tier
	Secret bool
	rule   rule
}

type Group struct {
	ID      int
	Series  []Series
	Singles []Single
}

func Catalogue() []Group {
	return catalogue
}

type ruleKind int

const (
	sum ruleKind = iota + 1
	each
	grades
	visitDays
	bestVisitStreak
)

type rule struct {
	kind   ruleKind
	slots  []Slot
	grades []int
}

func sumOf(slots ...Slot) rule {
	return rule{kind: sum, slots: slots}
}

func eachOf(slots ...Slot) rule {
	return rule{kind: each, slots: slots}
}

func gradesOf(ids ...int) rule {
	return rule{kind: grades, grades: ids}
}

var catalogue = []Group{
	{
		ID: 1,
		Series: []Series{
			{rule: sumOf(SlotFourPlayerFirstStreakBest), Grades: []Grade{
				{ID: 1001, Target: 2, Tier: Bronze},
				{ID: 1002, Target: 3, Tier: Silver},
				{ID: 1003, Target: 4, Tier: Gold},
			}},
			{rule: sumOf(SlotFourPlayerSecondOrBetterStreakBest), Grades: []Grade{
				{ID: 1004, Target: 3, Tier: Bronze},
				{ID: 1005, Target: 5, Tier: Silver},
				{ID: 1006, Target: 7, Tier: Gold},
			}},
			{rule: sumOf(SlotFourPlayerThirdOrBetterStreakBest), Grades: []Grade{
				{ID: 1007, Target: 2, Tier: Bronze},
				{ID: 1008, Target: 8, Tier: Silver},
				{ID: 1009, Target: 15, Tier: Gold},
			}},
			{rule: sumOf(SlotSanmaFirstStreakBest), Grades: []Grade{
				{ID: 1010, Target: 2, Tier: Bronze},
				{ID: 1011, Target: 3, Tier: Silver},
				{ID: 1012, Target: 4, Tier: Gold},
			}},
			{rule: sumOf(SlotSanmaSecondOrBetterStreakBest), Grades: []Grade{
				{ID: 1013, Target: 2, Tier: Bronze},
				{ID: 1014, Target: 5, Tier: Silver},
				{ID: 1015, Target: 10, Tier: Gold},
			}},
		},
	},
	{
		ID: 2,
		Series: []Series{
			{rule: sumOf(SlotRiichi), Grades: []Grade{
				{ID: 2001, Target: 1, Tier: Bronze},
				{ID: 2002, Target: 25, Tier: Bronze},
				{ID: 2003, Target: 150, Tier: Silver},
			}},
			{rule: sumOf(SlotIppatsu), Grades: []Grade{
				{ID: 2004, Target: 1, Tier: Bronze},
				{ID: 2005, Target: 10, Tier: Bronze},
				{ID: 2006, Target: 30, Tier: Silver},
			}},
			{rule: sumOf(SlotPinfu), Grades: []Grade{
				{ID: 2007, Target: 1, Tier: Bronze},
				{ID: 2008, Target: 15, Tier: Bronze},
				{ID: 2009, Target: 75, Tier: Silver},
			}},
			{rule: sumOf(SlotTanyao), Grades: []Grade{
				{ID: 2010, Target: 1, Tier: Bronze},
				{ID: 2011, Target: 15, Tier: Bronze},
				{ID: 2012, Target: 75, Tier: Silver},
			}},
			{rule: sumOf(SlotHonitsu), Grades: []Grade{
				{ID: 2013, Target: 1, Tier: Bronze},
				{ID: 2014, Target: 5, Tier: Bronze},
				{ID: 2015, Target: 20, Tier: Silver},
			}},
			{rule: sumOf(SlotChinitsu), Grades: []Grade{
				{ID: 2016, Target: 1, Tier: Bronze},
				{ID: 2017, Target: 3, Tier: Silver},
			}},
			{rule: sumOf(SlotEastHand), Grades: []Grade{
				{ID: 2018, Target: 1, Tier: Bronze},
				{ID: 2019, Target: 5, Tier: Bronze},
				{ID: 2020, Target: 10, Tier: Silver},
				{ID: 2021, Target: 20, Tier: Gold},
			}},
			{rule: sumOf(SlotSouthHand), Grades: []Grade{
				{ID: 2022, Target: 1, Tier: Bronze},
				{ID: 2023, Target: 5, Tier: Bronze},
				{ID: 2024, Target: 10, Tier: Silver},
				{ID: 2025, Target: 20, Tier: Gold},
			}},
			{rule: sumOf(SlotWestHand), Grades: []Grade{
				{ID: 2026, Target: 1, Tier: Bronze},
				{ID: 2027, Target: 2, Tier: Bronze},
				{ID: 2028, Target: 4, Tier: Silver},
				{ID: 2029, Target: 8, Tier: Gold},
			}},
			{rule: sumOf(SlotNorthHand), Grades: []Grade{
				{ID: 2030, Target: 1, Tier: Bronze},
				{ID: 2031, Target: 2, Tier: Bronze},
				{ID: 2032, Target: 4, Tier: Silver},
				{ID: 2033, Target: 8, Tier: Gold},
			}},
			{rule: sumOf(SlotHaku), Grades: []Grade{
				{ID: 2034, Target: 1, Tier: Bronze},
				{ID: 2035, Target: 5, Tier: Bronze},
				{ID: 2036, Target: 10, Tier: Bronze},
				{ID: 2037, Target: 20, Tier: Silver},
				{ID: 2038, Target: 30, Tier: Gold},
			}},
			{rule: sumOf(SlotHatsu), Grades: []Grade{
				{ID: 2039, Target: 1, Tier: Bronze},
				{ID: 2040, Target: 5, Tier: Bronze},
				{ID: 2041, Target: 10, Tier: Bronze},
				{ID: 2042, Target: 20, Tier: Silver},
				{ID: 2043, Target: 30, Tier: Gold},
			}},
			{rule: sumOf(SlotChun), Grades: []Grade{
				{ID: 2044, Target: 1, Tier: Bronze},
				{ID: 2045, Target: 5, Tier: Bronze},
				{ID: 2046, Target: 10, Tier: Bronze},
				{ID: 2047, Target: 20, Tier: Silver},
				{ID: 2048, Target: 30, Tier: Gold},
			}},
			{rule: sumOf(SlotToitoi), Grades: []Grade{
				{ID: 2049, Target: 1, Tier: Bronze},
				{ID: 2050, Target: 2, Tier: Bronze},
				{ID: 2051, Target: 5, Tier: Gold},
			}},
			{rule: sumOf(SlotChiitoitsu), Grades: []Grade{
				{ID: 2052, Target: 1, Tier: Bronze},
				{ID: 2053, Target: 3, Tier: Bronze},
				{ID: 2054, Target: 10, Tier: Silver},
			}},
		},
		Singles: []Single{
			{ID: 2055, Target: 1, Tier: Bronze, rule: sumOf(SlotMenzenTsumo)},
			{ID: 2056, Target: 1, Tier: Silver, rule: sumOf(SlotChankan)},
			{ID: 2057, Target: 1, Tier: Bronze, rule: sumOf(SlotRinshan)},
			{ID: 2058, Target: 1, Tier: Bronze, rule: sumOf(SlotHaitei)},
			{ID: 2059, Target: 1, Tier: Bronze, rule: sumOf(SlotHoutei)},
			{ID: 2060, Target: 1, Tier: Bronze, rule: sumOf(SlotAnySeatWind)},
			{ID: 2061, Target: 1, Tier: Bronze, rule: sumOf(SlotAnyRoundWind)},
			{ID: 2062, Target: 1, Tier: Bronze, rule: sumOf(SlotIipeikou)},
			{ID: 2063, Target: 1, Tier: Bronze, rule: sumOf(SlotChanta)},
			{ID: 2064, Target: 1, Tier: Bronze, rule: sumOf(SlotIttsu)},
			{ID: 2065, Target: 1, Tier: Bronze, rule: sumOf(SlotSanshokuDoujun)},
			{ID: 2066, Target: 1, Tier: Bronze, rule: sumOf(SlotDoubleRiichi)},
			{ID: 2067, Target: 1, Tier: Silver, rule: sumOf(SlotSanshokuDoukou)},
			{ID: 2068, Target: 1, Tier: Gold, rule: sumOf(SlotSankantsu)},
			{ID: 2069, Target: 1, Tier: Bronze, rule: sumOf(SlotSanankou)},
			{ID: 2070, Target: 1, Tier: Silver, rule: sumOf(SlotShousangen)},
			{ID: 2071, Target: 1, Tier: Silver, rule: sumOf(SlotHonroutou)},
			{ID: 2072, Target: 1, Tier: Silver, rule: sumOf(SlotJunchan)},
			{ID: 2073, Target: 1, Tier: Silver, rule: sumOf(SlotRyanpeikou)},
			{ID: 2074, Target: 1, Tier: Bronze, rule: sumOf(SlotDora)},
			{ID: 2075, Target: 1, Tier: Bronze, rule: sumOf(SlotAkaDora)},
			{ID: 2076, Target: 1, Tier: Bronze, rule: sumOf(SlotUraDora)},
			{ID: 2077, Target: 1, Tier: Bronze, rule: sumOf(SlotNorthDora)},
			{ID: 2078, Target: 1, Tier: Bronze, rule: sumOf(SlotNagashiMangan)},
			{ID: 2079, Target: 4, Tier: Gold, rule: gradesOf(2020, 2024, 2028, 2032)},
			{ID: 2080, Target: 3, Tier: Gold, rule: gradesOf(2037, 2042, 2047)},
			{ID: 2081, Target: 19, Tier: Gold, rule: eachOf(
				SlotMenzenTsumo,
				SlotRiichi,
				SlotIppatsu,
				SlotChankan,
				SlotRinshan,
				SlotHaitei,
				SlotHoutei,
				SlotPinfu,
				SlotTanyao,
				SlotIipeikou,
				SlotHaku,
				SlotHatsu,
				SlotChun,
				SlotAnySeatWind,
				SlotAnyRoundWind,
				SlotDora,
				SlotAkaDora,
				SlotUraDora,
				SlotNorthDora,
			)},
			{ID: 2082, Target: 11, Tier: Gold, rule: eachOf(
				SlotDoubleRiichi,
				SlotSanshokuDoujun,
				SlotIttsu,
				SlotChanta,
				SlotHonroutou,
				SlotToitoi,
				SlotSanankou,
				SlotSankantsu,
				SlotSanshokuDoukou,
				SlotChiitoitsu,
				SlotShousangen,
			)},
			{ID: 2083, Target: 4, Tier: Gold, rule: eachOf(SlotHonitsu, SlotJunchan, SlotRyanpeikou, SlotChinitsu)},
		},
	},
	{
		ID: 3,
		Series: []Series{
			{rule: sumOf(SlotYakumanHands), Grades: []Grade{
				{ID: 3001, Target: 1, Tier: Silver},
				{ID: 3002, Target: 2, Tier: Silver},
				{ID: 3003, Target: 3, Tier: Gold},
			}},
			{rule: eachOf(
				SlotKokushi,
				SlotChuuren,
				SlotSuuankou,
				SlotDaisangen,
				SlotShousuushii,
				SlotRyuuiisou,
				SlotSuukantsu,
				SlotTsuuiisou,
				SlotChinroutou,
				SlotDaisuushii,
				SlotKokushiThirteenWait,
				SlotSuuankouTanki,
				SlotJunseiChuuren,
				SlotTenhou,
				SlotChiihou,
				SlotKazoeYakuman,
			), Grades: []Grade{
				{ID: 3004, Target: 2, Tier: Silver},
				{ID: 3005, Target: 3, Tier: Gold},
				{ID: 3006, Target: 4, Tier: Gold},
			}},
		},
		Singles: []Single{
			{ID: 3007, Target: 1, Tier: Silver, rule: sumOf(SlotTenhou)},
			{ID: 3008, Target: 1, Tier: Silver, rule: sumOf(SlotChiihou)},
			{ID: 3009, Target: 1, Tier: Silver, rule: sumOf(SlotDaisangen)},
			{ID: 3010, Target: 1, Tier: Silver, rule: sumOf(SlotSuuankou, SlotSuuankouTanki)},
			{ID: 3011, Target: 1, Tier: Silver, rule: sumOf(SlotTsuuiisou)},
			{ID: 3012, Target: 1, Tier: Silver, rule: sumOf(SlotRyuuiisou)},
			{ID: 3013, Target: 1, Tier: Silver, rule: sumOf(SlotChinroutou)},
			{ID: 3014, Target: 1, Tier: Silver, rule: sumOf(SlotKokushi, SlotKokushiThirteenWait)},
			{ID: 3015, Target: 1, Tier: Silver, rule: sumOf(SlotShousuushii)},
			{ID: 3016, Target: 1, Tier: Silver, rule: sumOf(SlotSuukantsu)},
			{ID: 3017, Target: 1, Tier: Silver, rule: sumOf(SlotChuuren, SlotJunseiChuuren)},
			{ID: 3018, Target: 1, Tier: Silver, rule: sumOf(SlotJunseiChuuren)},
			{ID: 3019, Target: 1, Tier: Silver, rule: sumOf(SlotSuuankouTanki)},
			{ID: 3020, Target: 1, Tier: Silver, rule: sumOf(SlotKokushiThirteenWait)},
			{ID: 3021, Target: 1, Tier: Silver, rule: sumOf(SlotDaisuushii)},
			{ID: 3022, Target: 1, Tier: Silver, rule: sumOf(SlotKazoeYakuman)},
		},
	},
	{
		ID: 4,
		Series: []Series{
			{rule: sumOf(SlotRon), Grades: []Grade{
				{ID: 4001, Target: 5, Tier: Bronze},
				{ID: 4002, Target: 30, Tier: Bronze},
				{ID: 4003, Target: 100, Tier: Silver},
				{ID: 4004, Target: 250, Tier: Gold},
			}},
			{rule: sumOf(SlotTsumo), Grades: []Grade{
				{ID: 4005, Target: 3, Tier: Bronze},
				{ID: 4006, Target: 15, Tier: Bronze},
				{ID: 4007, Target: 60, Tier: Silver},
				{ID: 4008, Target: 150, Tier: Gold},
			}},
			{rule: sumOf(SlotDamaten), Grades: []Grade{
				{ID: 4080, Target: 1, Tier: Bronze},
				{ID: 4081, Target: 10, Tier: Bronze},
				{ID: 4082, Target: 50, Tier: Silver},
			}},
			{rule: sumOf(SlotHanchanWithoutDealIn), Grades: []Grade{
				{ID: 4083, Target: 1, Tier: Bronze},
				{ID: 4084, Target: 10, Tier: Silver},
				{ID: 4085, Target: 25, Tier: Gold},
			}},
			{rule: sumOf(SlotTonpuuGames, SlotHanchanGames), Grades: []Grade{
				{ID: 4009, Target: 1, Tier: Bronze},
				{ID: 4010, Target: 10, Tier: Bronze},
				{ID: 4011, Target: 30, Tier: Bronze},
				{ID: 4012, Target: 75, Tier: Silver},
				{ID: 4013, Target: 150, Tier: Silver},
				{ID: 4014, Target: 300, Tier: Gold},
			}},
			{rule: sumOf(SlotFourPlayerFirst, SlotFourPlayerSecond, SlotFourPlayerThird, SlotFourPlayerFourth), Grades: []Grade{
				{ID: 4015, Target: 1, Tier: Bronze},
				{ID: 4016, Target: 10, Tier: Bronze},
				{ID: 4017, Target: 53, Tier: Bronze},
				{ID: 4018, Target: 100, Tier: Silver},
				{ID: 4019, Target: 200, Tier: Gold},
			}},
			{rule: sumOf(SlotSanmaFirst, SlotSanmaSecond, SlotSanmaThird), Grades: []Grade{
				{ID: 4020, Target: 1, Tier: Bronze},
				{ID: 4021, Target: 10, Tier: Bronze},
				{ID: 4022, Target: 33, Tier: Bronze},
				{ID: 4023, Target: 66, Tier: Silver},
				{ID: 4024, Target: 100, Tier: Gold},
			}},
			{rule: sumOf(SlotTonpuuGames), Grades: []Grade{
				{ID: 4025, Target: 1, Tier: Bronze},
				{ID: 4026, Target: 10, Tier: Bronze},
				{ID: 4027, Target: 40, Tier: Bronze},
				{ID: 4028, Target: 100, Tier: Silver},
				{ID: 4029, Target: 200, Tier: Gold},
			}},
			{rule: sumOf(SlotHanchanGames), Grades: []Grade{
				{ID: 4030, Target: 1, Tier: Bronze},
				{ID: 4031, Target: 10, Tier: Bronze},
				{ID: 4032, Target: 30, Tier: Bronze},
				{ID: 4033, Target: 75, Tier: Silver},
				{ID: 4034, Target: 150, Tier: Gold},
			}},
			{rule: sumOf(SlotFourPlayerFirst), Grades: []Grade{
				{ID: 4035, Target: 3, Tier: Bronze},
				{ID: 4036, Target: 15, Tier: Silver},
				{ID: 4037, Target: 50, Tier: Gold},
			}},
			{rule: sumOf(SlotFourPlayerSecond), Grades: []Grade{
				{ID: 4038, Target: 3, Tier: Bronze},
				{ID: 4039, Target: 15, Tier: Silver},
				{ID: 4040, Target: 50, Tier: Gold},
			}},
			{rule: sumOf(SlotFourPlayerThird), Grades: []Grade{
				{ID: 4041, Target: 3, Tier: Bronze},
				{ID: 4042, Target: 15, Tier: Bronze},
				{ID: 4043, Target: 50, Tier: Silver},
			}},
			{rule: sumOf(SlotFourPlayerFourth), Grades: []Grade{
				{ID: 4044, Target: 3, Tier: Bronze},
				{ID: 4045, Target: 15, Tier: Bronze},
			}},
			{rule: sumOf(SlotSanmaFirst), Grades: []Grade{
				{ID: 4046, Target: 3, Tier: Bronze},
				{ID: 4047, Target: 10, Tier: Silver},
				{ID: 4048, Target: 30, Tier: Gold},
			}},
			{rule: sumOf(SlotSanmaSecond), Grades: []Grade{
				{ID: 4049, Target: 3, Tier: Bronze},
				{ID: 4050, Target: 10, Tier: Bronze},
				{ID: 4051, Target: 30, Tier: Silver},
			}},
			{rule: sumOf(SlotSanmaThird), Grades: []Grade{
				{ID: 4052, Target: 3, Tier: Bronze},
				{ID: 4053, Target: 10, Tier: Bronze},
			}},
			{rule: sumOf(SlotFirstFromEast), Grades: []Grade{
				{ID: 4054, Target: 1, Tier: Bronze},
				{ID: 4055, Target: 4, Tier: Bronze},
				{ID: 4056, Target: 10, Tier: Silver},
			}},
			{rule: sumOf(SlotFirstFromSouth), Grades: []Grade{
				{ID: 4057, Target: 1, Tier: Bronze},
				{ID: 4058, Target: 4, Tier: Bronze},
				{ID: 4059, Target: 10, Tier: Silver},
			}},
			{rule: sumOf(SlotFirstFromWest), Grades: []Grade{
				{ID: 4060, Target: 1, Tier: Bronze},
				{ID: 4061, Target: 4, Tier: Bronze},
				{ID: 4062, Target: 10, Tier: Silver},
			}},
			{rule: sumOf(SlotFirstFromNorth), Grades: []Grade{
				{ID: 4063, Target: 1, Tier: Bronze},
				{ID: 4064, Target: 4, Tier: Bronze},
				{ID: 4065, Target: 10, Tier: Silver},
			}},
			{rule: sumOf(SlotFourPlayerBestScore), Grades: []Grade{
				{ID: 4086, Target: 50000, Tier: Bronze},
				{ID: 4087, Target: 60000, Tier: Silver},
				{ID: 4088, Target: 70000, Tier: Gold},
			}},
			{rule: sumOf(SlotMangan), Grades: []Grade{
				{ID: 4066, Target: 1, Tier: Bronze},
				{ID: 4067, Target: 25, Tier: Silver},
				{ID: 4068, Target: 75, Tier: Gold},
			}},
			{rule: sumOf(SlotHaneman), Grades: []Grade{
				{ID: 4069, Target: 1, Tier: Bronze},
				{ID: 4070, Target: 10, Tier: Silver},
				{ID: 4071, Target: 30, Tier: Gold},
			}},
			{rule: sumOf(SlotBaiman), Grades: []Grade{
				{ID: 4072, Target: 1, Tier: Bronze},
				{ID: 4073, Target: 3, Tier: Silver},
				{ID: 4074, Target: 5, Tier: Gold},
			}},
			{rule: sumOf(SlotSanbaiman), Grades: []Grade{
				{ID: 4075, Target: 1, Tier: Silver},
				{ID: 4076, Target: 2, Tier: Gold},
				{ID: 4077, Target: 3, Tier: Gold},
			}},
		},
		Singles: []Single{
			{ID: 4078, Target: 4, Tier: Gold, rule: gradesOf(4056, 4059, 4062, 4065)},
			{ID: 4079, Target: 1, Tier: Bronze, Secret: true, rule: sumOf(SlotFinishedAtZero)},
			{ID: 4089, Target: 1, Tier: Bronze, Secret: true, rule: sumOf(SlotYakumanDealIns)},
		},
	},
	{
		ID: 5,
		Series: []Series{
			{rule: rule{kind: visitDays}, Grades: []Grade{
				{ID: 5001, Target: 1, Tier: Bronze},
				{ID: 5002, Target: 3, Tier: Bronze},
				{ID: 5003, Target: 7, Tier: Bronze},
				{ID: 5004, Target: 14, Tier: Bronze},
				{ID: 5005, Target: 21, Tier: Bronze},
				{ID: 5006, Target: 30, Tier: Bronze},
				{ID: 5007, Target: 60, Tier: Bronze},
				{ID: 5008, Target: 90, Tier: Gold},
			}},
			{rule: rule{kind: bestVisitStreak}, Grades: []Grade{
				{ID: 5014, Target: 3, Tier: Bronze},
				{ID: 5015, Target: 7, Tier: Bronze},
				{ID: 5016, Target: 10, Tier: Bronze},
				{ID: 5017, Target: 15, Tier: Silver},
				{ID: 5018, Target: 23, Tier: Silver},
				{ID: 5019, Target: 30, Tier: Gold},
			}},
		},
	},
}
