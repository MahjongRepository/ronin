package store

type PlayerStats struct {
	Places           [4]int      `json:"places,omitzero"`
	FinalScoreTenths int         `json:"final_score_tenths,omitzero"`
	Negative         int         `json:"negative,omitzero"`
	Tobi             int         `json:"tobi,omitzero"`
	Rounds           int         `json:"rounds,omitzero"`
	WinsRiichi       int         `json:"wins_riichi,omitzero"`
	WinsOpen         int         `json:"wins_open,omitzero"`
	WinsDama         int         `json:"wins_dama,omitzero"`
	Tsumo            int         `json:"tsumo,omitzero"`
	DealIns          int         `json:"deal_ins,omitzero"`
	Riichi           int         `json:"riichi,omitzero"`
	Called           int         `json:"called,omitzero"`
	WinPoints        int         `json:"win_points,omitzero"`
	WinTurns         int         `json:"win_turns,omitzero"`
	MaxDealerRepeats int         `json:"max_dealer_repeats,omitzero"`
	Yaku             map[int]int `json:"yaku,omitzero"`
}

func (s PlayerStats) Merge(o PlayerStats) PlayerStats {
	merged := PlayerStats{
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

	return merged
}
