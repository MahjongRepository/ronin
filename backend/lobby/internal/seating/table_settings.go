package seating

import (
	"database/sql/driver"
	"encoding/json"
	"errors"
	"fmt"
	"slices"

	"github.com/MahjongRepository/ronin/backend/lobby/internal/gameserver"
)

const (
	secondsPerMinute = 60
	turboTimer       = "turbo"
)

type timerSeconds struct {
	turn int
	bank int
}

var (
	tableTimers = map[string]timerSeconds{
		"3+5":   {turn: 3, bank: 5},
		"5+10":  {turn: 5, bank: 10},
		"5+20":  {turn: 5, bank: 20},
		"60+0":  {turn: 60, bank: 0},
		"600+0": {turn: 600, bank: 0},
	}
	liveDelaysInMinutes = []int{0, 5}
	errStoredTable      = errors.New("not table settings the lobby knows")
	standardTable       = TableSettings{
		Length: gameserver.Hanchan, Timer: "5+20", LiveDelayMinutes: 5, Hints: true,
		StartingScore: gameserver.StandardStartingScore, Uma: gameserver.NarrowUma, Oka: true, Tobi: true,
		Agariyame: true, ExtraRound: true, SplitTies: false, DoubleYakuman: true, TripleRonDraw: false,
	}
)

type TableSettings struct {
	Length           gameserver.GameLength `json:"length"`
	Timer            string                `json:"timer"`
	LiveDelayMinutes int                   `json:"live_delay_minutes"`
	Hints            bool                  `json:"hints"`
	gameserver.Rules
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

func (t TableSettings) IsTurbo() bool {
	return t.Timer == turboTimer
}

func (t TableSettings) applyTo(game *gameserver.NewGame) {
	if t.IsTurbo() {
		game.Turbo = true
	} else {
		timer := tableTimers[t.Timer]
		game.TurnSeconds = new(timer.turn)
		game.BankSeconds = new(timer.bank)
	}

	game.ObserveDelaySeconds = new(t.ObserveDelaySeconds())
	game.Hints = new(t.Hints)
	game.Length = new(t.Length)
	if game.Mode.TakesRules() {
		game.Rules = new(t.Rules)
	}
}

type TableChange struct {
	Length           *gameserver.GameLength `json:"length"`
	Timer            *string                `json:"timer"`
	LiveDelayMinutes *int                   `json:"live_delay_minutes"`
	Hints            *bool                  `json:"hints"`
	StartingScore    *int                   `json:"starting_score"`
	Uma              *string                `json:"uma"`
	Oka              *bool                  `json:"oka"`
	Tobi             *bool                  `json:"tobi"`
	Agariyame        *bool                  `json:"agariyame"`
	ExtraRound       *bool                  `json:"extra_round"`
	SplitTies        *bool                  `json:"split_ties"`
	DoubleYakuman    *bool                  `json:"double_yakuman"`
	TripleRonDraw    *bool                  `json:"triple_ron_draw"`
}

func (c TableChange) isEmpty() bool {
	return c == TableChange{}
}

func (c TableChange) IsApplicable() bool {
	return !c.isEmpty() && c.isValid()
}

func (c TableChange) isComplete() bool {
	return c.Length != nil && c.Timer != nil && c.LiveDelayMinutes != nil && c.Hints != nil && c.namesEveryRule()
}

func (c TableChange) namesEveryRule() bool {
	return c.StartingScore != nil && c.Uma != nil && c.Oka != nil && c.Tobi != nil && c.Agariyame != nil &&
		c.ExtraRound != nil && c.SplitTies != nil && c.DoubleYakuman != nil && c.TripleRonDraw != nil
}

func (c TableChange) isValid() bool {
	isKnownTimer := func(timer string) bool {
		_, known := tableTimers[timer]
		return known || timer == turboTimer
	}
	isKnownDelay := func(minutes int) bool { return slices.Contains(liveDelaysInMinutes, minutes) }

	return isAbsentOr(c.Length, gameserver.GameLength.IsKnown) && isAbsentOr(c.Timer, isKnownTimer) &&
		isAbsentOr(c.LiveDelayMinutes, isKnownDelay) &&
		isAbsentOr(c.StartingScore, gameserver.IsStartingScore) && isAbsentOr(c.Uma, gameserver.IsKnownUma)
}

func isAbsentOr[T any](change *T, isKnown func(T) bool) bool {
	return change == nil || isKnown(*change)
}

func (c TableChange) MergedOnto(table TableSettings) TableSettings {
	merge(&table.Length, c.Length)
	merge(&table.Timer, c.Timer)
	merge(&table.LiveDelayMinutes, c.LiveDelayMinutes)
	merge(&table.Hints, c.Hints)
	merge(&table.StartingScore, c.StartingScore)
	merge(&table.Uma, c.Uma)
	merge(&table.Oka, c.Oka)
	merge(&table.Tobi, c.Tobi)
	merge(&table.Agariyame, c.Agariyame)
	merge(&table.ExtraRound, c.ExtraRound)
	merge(&table.SplitTies, c.SplitTies)
	merge(&table.DoubleYakuman, c.DoubleYakuman)
	merge(&table.TripleRonDraw, c.TripleRonDraw)
	return table
}

func merge[T any](setting, change *T) {
	if change != nil {
		*setting = *change
	}
}
