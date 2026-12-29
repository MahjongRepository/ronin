package bots

import (
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
)

type Level string

const (
	Easy      Level = "easy"
	Medium    Level = "medium"
	Tsumogiri Level = "tsumogiri"
)

type Feed struct {
	game        string
	seat        tile.Seat
	level       Level
	ruleset     wireRuleset
	firstDealer int
	round       uint32
	hand        []wireEvent
}

func NewFeed(game string, seat tile.Seat, level Level, ruleset play.Ruleset) *Feed {
	return &Feed{game: game, seat: seat, level: level, ruleset: rulesetOf(ruleset)}
}

func (f *Feed) Level() Level {
	return f.level
}

func (f *Feed) Follow(events []play.Emitted) {
	for _, emitted := range events {
		if !emitted.To.Includes(f.seat) {
			continue
		}

		if started, ok := emitted.Event.(play.GameStarted); ok {
			f.firstDealer = started.FirstDealer.Index()
		}

		if started, ok := emitted.Event.(play.RoundStarted); ok {
			f.round, f.hand = started.Header.RoundNumber, nil
		}

		if event, ok := eventOf(emitted.Event); ok {
			f.hand = append(f.hand, event)
		}
	}
}

func (f *Feed) Question(decision play.Decision) Question {
	return Question{
		Game:        f.game,
		Seat:        f.seat,
		Level:       f.level,
		Decision:    decision,
		ruleset:     f.ruleset,
		firstDealer: f.firstDealer,
		round:       f.round,
		hand:        f.hand,
	}
}

type Question struct {
	Game     string
	Seat     tile.Seat
	Level    Level
	Decision play.Decision

	ruleset     wireRuleset
	firstDealer int
	round       uint32
	hand        []wireEvent
}

func (q Question) request(from int) decideRequest {
	return decideRequest{
		Type:        "decide",
		Game:        q.Game,
		Seat:        q.Seat.Index(),
		Level:       q.Level,
		Ruleset:     q.ruleset,
		FirstDealer: q.firstDealer,
		Round:       q.round,
		From:        from,
		Events:      q.hand[from:],
		Decision:    decisionOf(q.Decision),
	}
}
