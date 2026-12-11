package migrate

import (
	"errors"
	"fmt"
	"reflect"

	"github.com/MahjongRepository/ronin/backend/game_v2/engine"
	"github.com/MahjongRepository/ronin/backend/game_v2/engine/play"
	"github.com/MahjongRepository/ronin/backend/game_v2/engine/tile"
	"github.com/MahjongRepository/ronin/backend/game_v2/internal/messaging"
	"github.com/MahjongRepository/ronin/backend/game_v2/internal/replay"
	"github.com/MahjongRepository/ronin/backend/game_v2/internal/wire"
)

var errEndsEarly = errors.New("the game played again ends before its records do")

func withFuriten(stored []wire.Map) ([]wire.Map, error) {
	steps, seed, err := playAgain(stored)
	if err != nil {
		return nil, err
	}

	var roster messaging.Roster
	log := messaging.NewReplayLog(seed, roster)
	merged := furitenMerge{out: stored[:1:1], rest: stored[1:]}
	collected := 0
	for _, step := range steps {
		merged.keepSeatControls()
		if len(merged.rest) == 0 {
			break
		}

		err = log.Collect(step.Events, func() messaging.Table {
			return messaging.Table{Roster: roster, Record: step.Game.View(tile.Seats()[0]).Record}
		})
		if err != nil {
			return nil, err
		}

		replayed := log.RecordsSince(collected)
		collected += len(replayed)
		err = merged.add(replayed)
		if err != nil {
			return nil, err
		}
	}

	merged.keepSeatControls()
	if len(merged.rest) > 0 {
		return nil, errEndsEarly
	}

	return merged.out, nil
}

func playAgain(stored []wire.Map) ([]replay.Step, engine.Seed, error) {
	content, err := wire.EncodeReplay(underTenhouRules(stored))
	if err != nil {
		return nil, engine.Seed{}, err
	}

	loaded, err := replay.Load(content)
	if err != nil {
		return nil, engine.Seed{}, err
	}

	steps, err := replay.Run(engine.Setup{Ruleset: loaded.Ruleset, Walls: play.Seeded{Seed: loaded.Seed}}, loaded.Actions)
	return steps, loaded.Seed, err
}

func underTenhouRules(records []wire.Map) []wire.Map {
	out := make([]wire.Map, 0, len(records))
	for _, record := range records {
		settings, _ := record.Get(wire.KeyGameSettings)
		envelope, _ := settings.(wire.StrMap)
		profile, _ := envelope.Get("id")
		if profile == wire.Int(wire.MigratedRulesProfileID) {
			record = replaced(record, wire.KeyGameSettings, wire.ReplaySettings(play.RulesetTenhou))
		}

		out = append(out, record)
	}

	return out
}

type furitenMerge struct {
	out  []wire.Map
	rest []wire.Map
}

func (m *furitenMerge) keep() {
	m.out = append(m.out, m.rest[0])
	m.rest = m.rest[1:]
}

func (m *furitenMerge) keepSeatControls() {
	for len(m.rest) > 0 && eventOf(m.rest[0]) == wire.EventSeatControl {
		m.keep()
	}
}

func (m *furitenMerge) add(replayed []wire.Map) error {
	for _, record := range replayed {
		if eventOf(record) == wire.EventFuriten {
			m.out = append(m.out, record)
			continue
		}

		m.keepSeatControls()
		if len(m.rest) == 0 {
			return nil
		}

		if !matches(m.rest[0], record) {
			return fmt.Errorf("the game played again differs from its record of event %d", eventOf(m.rest[0]))
		}

		m.keep()
	}

	return nil
}

func matches(stored, replayed wire.Map) bool {
	event := eventOf(stored)
	if event == wire.EventDraw || event == wire.EventDiscard || event == wire.EventMeld {
		return reflect.DeepEqual(stored, replayed)
	}

	return event == eventOf(replayed)
}

func eventOf(record wire.Map) wire.EventType {
	event, _ := intOf(record, wire.KeyEventType)
	return wire.EventType(event)
}
