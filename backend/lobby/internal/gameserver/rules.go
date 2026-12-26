package gameserver

import "slices"

const (
	StandardStartingScore = 25000
	minStartingScore      = 10000
	maxStartingScore      = 100000
	startingScoreUnit     = 100
	NarrowUma             = "20/10"
	wideUma               = "30/10"
)

// Rules are the rules of a four-player game a table chooses; a sanma game always plays Ronin's own.
type Rules struct {
	StartingScore int    `json:"starting_score"`
	Uma           string `json:"uma"`
	Oka           bool   `json:"oka"`
	Tobi          bool   `json:"tobi"`
	Agariyame     bool   `json:"agariyame"`
	ExtraRound    bool   `json:"extra_round"`
	SplitTies     bool   `json:"split_ties"`
	DoubleYakuman bool   `json:"double_yakuman"`
	TripleRonDraw bool   `json:"triple_ron_draw"`
}

func IsStartingScore(score int) bool {
	return score >= minStartingScore && score <= maxStartingScore && score%startingScoreUnit == 0
}

func IsKnownUma(uma string) bool {
	return slices.Contains([]string{NarrowUma, wideUma}, uma)
}
