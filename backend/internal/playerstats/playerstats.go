package playerstats

import "slices"

// YakumanWin is one yakuman win: the game, the winner's seat, the game's deal it was won in (counted
// from 0, repeats included) and its yakuman yaku ids. A win without any is a counted (kazoe) yakuman.
type YakumanWin struct {
	GameID string `json:"game_id"`
	Seat   int    `json:"seat"`
	Round  int    `json:"round"`
	Yaku   []int  `json:"yaku,omitzero"`
}

type Stats struct {
	Places           [4]int         `json:"places,omitzero"`
	FinalScoreTenths int            `json:"final_score_tenths,omitzero"`
	Negative         int            `json:"negative,omitzero"`
	Tobi             int            `json:"tobi,omitzero"`
	Rounds           int            `json:"rounds,omitzero"`
	WinsRiichi       int            `json:"wins_riichi,omitzero"`
	WinsOpen         int            `json:"wins_open,omitzero"`
	WinsDama         int            `json:"wins_dama,omitzero"`
	Tsumo            int            `json:"tsumo,omitzero"`
	DealIns          int            `json:"deal_ins,omitzero"`
	Riichi           int            `json:"riichi,omitzero"`
	Called           int            `json:"called,omitzero"`
	WinPoints        int            `json:"win_points,omitzero"`
	WinTurns         int            `json:"win_turns,omitzero"`
	MaxDealerRepeats int            `json:"max_dealer_repeats,omitzero"`
	Yaku             map[int]int    `json:"yaku,omitzero"`
	ExhaustiveDraws  int            `json:"exhaustive_draws,omitzero"`
	TenpaiAtDraw     int            `json:"tenpai_at_draw,omitzero"`
	DealInPoints     int            `json:"deal_in_points,omitzero"`
	RiichiDealIns    int            `json:"riichi_deal_ins,omitzero"`
	CalledDealIns    int            `json:"called_deal_ins,omitzero"`
	ScoreDelta       int            `json:"score_delta,omitzero"`
	WinLimits        map[string]int `json:"win_limits,omitzero"`
	WinHan           int            `json:"win_han,omitzero"`
	DealerRounds     int            `json:"dealer_rounds,omitzero"`
	DealerWins       int            `json:"dealer_wins,omitzero"`
	RiichiChasing    int            `json:"riichi_chasing,omitzero"`
	RiichiChased     int            `json:"riichi_chased,omitzero"`
	RiichiTurns      int            `json:"riichi_turns,omitzero"`
	WinsUradora      int            `json:"wins_uradora,omitzero"`
	RiichiMultiWait  int            `json:"riichi_multi_wait,omitzero"`
	RiichiFuriten    int            `json:"riichi_furiten,omitzero"`
	Yakuman          []YakumanWin   `json:"yakuman,omitzero"`
}

func (s Stats) Merge(o Stats) Stats {
	merged := Stats{
		FinalScoreTenths: s.FinalScoreTenths + o.FinalScoreTenths,
		Negative:         s.Negative + o.Negative,
		Tobi:             s.Tobi + o.Tobi,
		Rounds:           s.Rounds + o.Rounds,
		WinsRiichi:       s.WinsRiichi + o.WinsRiichi,
		WinsOpen:         s.WinsOpen + o.WinsOpen,
		WinsDama:         s.WinsDama + o.WinsDama,
		Tsumo:            s.Tsumo + o.Tsumo,
		DealIns:          s.DealIns + o.DealIns,
		Riichi:           s.Riichi + o.Riichi,
		Called:           s.Called + o.Called,
		WinPoints:        s.WinPoints + o.WinPoints,
		WinTurns:         s.WinTurns + o.WinTurns,
		MaxDealerRepeats: max(s.MaxDealerRepeats, o.MaxDealerRepeats),
		ExhaustiveDraws:  s.ExhaustiveDraws + o.ExhaustiveDraws,
		TenpaiAtDraw:     s.TenpaiAtDraw + o.TenpaiAtDraw,
		DealInPoints:     s.DealInPoints + o.DealInPoints,
		RiichiDealIns:    s.RiichiDealIns + o.RiichiDealIns,
		CalledDealIns:    s.CalledDealIns + o.CalledDealIns,
		ScoreDelta:       s.ScoreDelta + o.ScoreDelta,
		WinHan:           s.WinHan + o.WinHan,
		DealerRounds:     s.DealerRounds + o.DealerRounds,
		DealerWins:       s.DealerWins + o.DealerWins,
		RiichiChasing:    s.RiichiChasing + o.RiichiChasing,
		RiichiChased:     s.RiichiChased + o.RiichiChased,
		RiichiTurns:      s.RiichiTurns + o.RiichiTurns,
		WinsUradora:      s.WinsUradora + o.WinsUradora,
		RiichiMultiWait:  s.RiichiMultiWait + o.RiichiMultiWait,
		RiichiFuriten:    s.RiichiFuriten + o.RiichiFuriten,
		Yakuman:          slices.Concat(s.Yakuman, o.Yakuman),
	}
	for i := range merged.Places {
		merged.Places[i] = s.Places[i] + o.Places[i]
	}

	for _, yaku := range []map[int]int{s.Yaku, o.Yaku} {
		for id, n := range yaku {
			if merged.Yaku == nil {
				merged.Yaku = make(map[int]int)
			}

			merged.Yaku[id] += n
		}
	}

	for _, limits := range []map[string]int{s.WinLimits, o.WinLimits} {
		for limit, n := range limits {
			if merged.WinLimits == nil {
				merged.WinLimits = make(map[string]int)
			}

			merged.WinLimits[limit] += n
		}
	}

	return merged
}
