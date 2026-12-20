package score

import (
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/internal/rules"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
)

type Rules struct {
	OpenTanyao          bool
	DoubleYakuman       bool
	KiriageMangan       bool
	FuForOpenPinfu      bool
	FuForPinfuTsumo     bool
	FuForDoubleWindPair int
	KazoeYakuman        bool
	Renhou              rules.Renhou
	RiichiStickValue    int
	HonbaValue          int
	Table               tile.Table
}

func HandRules(ruleset rules.Ruleset, table tile.Table) Rules {
	return Rules{
		OpenTanyao:          ruleset.OpenTanyao,
		DoubleYakuman:       ruleset.DoubleYakuman,
		KiriageMangan:       ruleset.KiriageMangan,
		FuForOpenPinfu:      ruleset.FuForOpenPinfu,
		FuForPinfuTsumo:     ruleset.FuForPinfuTsumo,
		FuForDoubleWindPair: ruleset.FuForDoubleWindPair,
		KazoeYakuman:        ruleset.KazoeYakuman,
		Renhou:              ruleset.Renhou,
		RiichiStickValue:    ruleset.RiichiStickValue,
		HonbaValue:          ruleset.HonbaValue,
		Table:               table,
	}
}

func (r Rules) scoresRenhouMangan() bool {
	return r.Renhou == rules.RenhouMangan
}

type Win uint8

const (
	WinRon Win = iota
	WinChankan
	WinHoutei
	WinTsumo
	WinRinshan
	WinHaitei
)

// IsTsumo reports whether w is won on the winner's own draw: tsumo, rinshan or haitei.
func (w Win) IsTsumo() bool {
	return w == WinTsumo || w == WinRinshan || w == WinHaitei
}

type Situation struct {
	Win          Win
	Riichi       play.Option[play.Riichi]
	FirstTurn    bool
	SeatWind     tile.Wind
	RoundWind    tile.Wind
	Honba        int
	RiichiSticks int
}

// IsDealer reports whether the winner is the dealer: its seat wind is East.
func (s Situation) IsDealer() bool {
	return s.SeatWind == tile.East
}
