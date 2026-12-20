package seating

import (
	"slices"

	"github.com/MahjongRepository/ronin/backend/lobby/internal/gameserver"
)

const secondsPerMinute = 60

type timerSeconds struct {
	turn int
	bank int
}

var (
	tableTimers = map[string]timerSeconds{
		"3+5":   {turn: 3, bank: 5},
		"5+10":  {turn: 5, bank: 10},
		"10+20": {turn: 10, bank: 20},
		"60+0":  {turn: 60, bank: 0},
		"300+0": {turn: 300, bank: 0},
	}
	liveDelaysInMinutes = []int{0, 5}
	standardTable       = tableSettings{Timer: "10+20", LiveDelayMinutes: 5, Hints: true}
)

type tableSettings struct {
	Timer            string `json:"timer"`
	LiveDelayMinutes int    `json:"live_delay_minutes"`
	Hints            bool   `json:"hints"`
}

func (t tableSettings) applyTo(game *gameserver.NewGame) {
	timer := tableTimers[t.Timer]
	game.TurnSeconds = new(timer.turn)
	game.BankSeconds = new(timer.bank)
	game.ObserveDelaySeconds = new(t.LiveDelayMinutes * secondsPerMinute)
	game.Hints = new(t.Hints)
}

type tableChange struct {
	Timer            *string `json:"timer"`
	LiveDelayMinutes *int    `json:"live_delay_minutes"`
	Hints            *bool   `json:"hints"`
}

func (c tableChange) isEmpty() bool {
	return c == tableChange{}
}

func (c tableChange) isComplete() bool {
	return c.Timer != nil && c.LiveDelayMinutes != nil && c.Hints != nil
}

func (c tableChange) isValid() bool {
	if c.Timer != nil {
		if _, known := tableTimers[*c.Timer]; !known {
			return false
		}
	}

	return c.LiveDelayMinutes == nil || slices.Contains(liveDelaysInMinutes, *c.LiveDelayMinutes)
}

func (c tableChange) mergedOnto(table tableSettings) tableSettings {
	if c.Timer != nil {
		table.Timer = *c.Timer
	}

	if c.LiveDelayMinutes != nil {
		table.LiveDelayMinutes = *c.LiveDelayMinutes
	}

	if c.Hints != nil {
		table.Hints = *c.Hints
	}

	return table
}
