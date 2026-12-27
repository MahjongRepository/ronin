package playerstats

import (
	"maps"
	"slices"
)

// YakumanWin is one yakuman win: the game, the winner's seat, the game's deal it was won in (counted
// from 0, repeats included) and its yakuman yaku ids. A win without any is a counted (kazoe) yakuman.
type YakumanWin struct {
	GameID string `json:"game_id"`
	Seat   int    `json:"seat"`
	Round  int    `json:"round"`
	Yaku   []int  `json:"yaku,omitzero"`
}

type Stats struct {
	Places           [4]int       `json:"places,omitzero"`
	Negative         int          `json:"negative,omitzero"`
	Rounds           int          `json:"rounds,omitzero"`
	WinsRiichi       int          `json:"wins_riichi,omitzero"`
	WinsOpen         int          `json:"wins_open,omitzero"`
	WinsDama         int          `json:"wins_dama,omitzero"`
	Tsumo            int          `json:"tsumo,omitzero"`
	DealIns          int          `json:"deal_ins,omitzero"`
	Riichi           int          `json:"riichi,omitzero"`
	Called           int          `json:"called,omitzero"`
	WinPoints        int          `json:"win_points,omitzero"`
	WinTurns         int          `json:"win_turns,omitzero"`
	MaxDealerRepeats int          `json:"max_dealer_repeats,omitzero"`
	Yaku             map[int]int  `json:"yaku,omitzero"`
	ExhaustiveDraws  int          `json:"exhaustive_draws,omitzero"`
	TenpaiAtDraw     int          `json:"tenpai_at_draw,omitzero"`
	DealInPoints     int          `json:"deal_in_points,omitzero"`
	RiichiDealIns    int          `json:"riichi_deal_ins,omitzero"`
	CalledDealIns    int          `json:"called_deal_ins,omitzero"`
	ScoreDelta       int          `json:"score_delta,omitzero"`
	WinsBelowMangan  int          `json:"wins_below_mangan,omitzero"`
	WinsYakuman      int          `json:"wins_yakuman,omitzero"`
	WinHan           int          `json:"win_han,omitzero"`
	DealerRounds     int          `json:"dealer_rounds,omitzero"`
	DealerWins       int          `json:"dealer_wins,omitzero"`
	RiichiChasing    int          `json:"riichi_chasing,omitzero"`
	RiichiChased     int          `json:"riichi_chased,omitzero"`
	RiichiTurns      int          `json:"riichi_turns,omitzero"`
	WinsUradora      int          `json:"wins_uradora,omitzero"`
	RiichiMultiWait  int          `json:"riichi_multi_wait,omitzero"`
	RiichiFuriten    int          `json:"riichi_furiten,omitzero"`
	Yakuman          []YakumanWin `json:"yakuman,omitzero"`
}

func (s Stats) Merge(o Stats) Stats {
	merged := s
	counters, added := merged.counters(), o.counters()
	for i, counter := range counters {
		*counter += *added[i]
	}

	merged.MaxDealerRepeats = max(s.MaxDealerRepeats, o.MaxDealerRepeats)
	merged.Yakuman = slices.Concat(s.Yakuman, o.Yakuman)
	merged.Yaku = maps.Clone(s.Yaku)
	if merged.Yaku == nil && len(o.Yaku) > 0 {
		merged.Yaku = make(map[int]int, len(o.Yaku))
	}

	for id, n := range o.Yaku {
		merged.Yaku[id] += n
	}

	return merged
}
