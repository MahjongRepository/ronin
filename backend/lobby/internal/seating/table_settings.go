package seating

import (
	"database/sql/driver"
	"encoding/json"
	"errors"
	"fmt"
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
		"600+0": {turn: 600, bank: 0},
	}
	liveDelaysInMinutes = []int{0, 5}
	errStoredTable      = errors.New("not table settings the lobby knows")
	standardTable       = TableSettings{Length: gameserver.Hanchan, Timer: "10+20", LiveDelayMinutes: 5, Hints: true}
)

type TableSettings struct {
	Length           gameserver.GameLength `json:"length"`
	Timer            string                `json:"timer"`
	LiveDelayMinutes int                   `json:"live_delay_minutes"`
	Hints            bool                  `json:"hints"`
}

func (t TableSettings) Value() (driver.Value, error) {
	encoded, err := json.Marshal(t)
	return string(encoded), err
}

func (t *TableSettings) Scan(stored any) error {
	if stored == nil {
		*t = standardTable
		return nil
	}

	text, ok := stored.(string)
	if !ok {
		return fmt.Errorf("%w: a %T", errStoredTable, stored)
	}

	var change TableChange
	if err := json.Unmarshal([]byte(text), &change); err != nil {
		return fmt.Errorf("decode table settings: %w", err)
	}

	if !change.isValid() {
		return fmt.Errorf("%w: %s", errStoredTable, text)
	}

	*t = change.MergedOnto(standardTable)
	return nil
}

func (t TableSettings) ObserveDelaySeconds() int {
	return t.LiveDelayMinutes * secondsPerMinute
}

func (t TableSettings) applyTo(game *gameserver.NewGame) {
	timer := tableTimers[t.Timer]
	game.TurnSeconds = new(timer.turn)
	game.BankSeconds = new(timer.bank)
	game.ObserveDelaySeconds = new(t.ObserveDelaySeconds())
	game.Hints = new(t.Hints)
	game.Length = new(t.Length)
}

type TableChange struct {
	Length           *gameserver.GameLength `json:"length"`
	Timer            *string                `json:"timer"`
	LiveDelayMinutes *int                   `json:"live_delay_minutes"`
	Hints            *bool                  `json:"hints"`
}

func (c TableChange) isEmpty() bool {
	return c == TableChange{}
}

func (c TableChange) IsApplicable() bool {
	return !c.isEmpty() && c.isValid()
}

func (c TableChange) isComplete() bool {
	return c.Length != nil && c.Timer != nil && c.LiveDelayMinutes != nil && c.Hints != nil
}

func (c TableChange) isValid() bool {
	if c.Length != nil && !c.Length.IsKnown() {
		return false
	}

	if c.Timer != nil {
		if _, known := tableTimers[*c.Timer]; !known {
			return false
		}
	}

	return c.LiveDelayMinutes == nil || slices.Contains(liveDelaysInMinutes, *c.LiveDelayMinutes)
}

func (c TableChange) MergedOnto(table TableSettings) TableSettings {
	if c.Length != nil {
		table.Length = *c.Length
	}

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
