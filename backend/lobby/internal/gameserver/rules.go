package gameserver

import "slices"

const (
	StartingScoreWithOka    = 25000
	startingScoreWithoutOka = 30000
	NarrowUma               = "20/10"
	wideUma                 = "30/10"
)

// Rules are the rules of a four-player game a table chooses; a sanma game always plays Ronin's own.
type Rules struct {
	StartingScore int    `json:"starting_score"`
	Uma           string `json:"uma"`
	Tobi          bool   `json:"tobi"`
	Agariyame     bool   `json:"agariyame"`
	ExtraRound    bool   `json:"extra_round"`
	SplitTies     bool   `json:"split_ties"`
	DoubleYakuman bool   `json:"double_yakuman"`
	TripleRonDraw bool   `json:"triple_ron_draw"`
}

func IsKnownStartingScore(score int) bool {
	return slices.Contains([]int{StartingScoreWithOka, startingScoreWithoutOka}, score)
}

func IsKnownUma(uma string) bool {
	return slices.Contains([]string{NarrowUma, wideUma}, uma)
}
