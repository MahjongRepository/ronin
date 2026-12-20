package gameserver

import "fmt"

type Mode string

const (
	FourPlayer Mode = ""
	Sanma      Mode = "sanma"
)

func (m Mode) SeatCount() int {
	if m == Sanma {
		return 3
	}

	return 4
}

func (m Mode) TakesStandbyBots() bool {
	return m == FourPlayer
}

func (m *Mode) UnmarshalText(text []byte) error {
	if Mode(text) != Sanma {
		return fmt.Errorf("unknown game mode %q", text)
	}

	*m = Sanma
	return nil
}
