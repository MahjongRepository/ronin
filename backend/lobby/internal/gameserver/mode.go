package gameserver

import "fmt"

type Mode string

const (
	FourPlayer Mode = ""
	Sanma      Mode = "sanma"
)

var Modes = [...]Mode{FourPlayer, Sanma}

type BotLevel string

type GameLength string

const (
	Hanchan  GameLength = "hanchan"
	Tonpusen GameLength = "tonpusen"
)

var GameLengths = [...]GameLength{Hanchan, Tonpusen}

func (l GameLength) IsKnown() bool {
	return l == Hanchan || l == Tonpusen
}

func (m Mode) GameType(length GameLength) string {
	if m == FourPlayer {
		return string(length)
	}

	return string(m) + "_" + string(length)
}

func (m Mode) SeatCount() int {
	if m == Sanma {
		return 3
	}

	return 4
}

func (m Mode) TakesRules() bool {
	return m == FourPlayer
}

func (m Mode) SeatsBotMembers() bool {
	return m == FourPlayer
}

func (m *Mode) UnmarshalText(text []byte) error {
	if Mode(text) != Sanma {
		return fmt.Errorf("unknown game mode %q", text)
	}

	*m = Sanma
	return nil
}
