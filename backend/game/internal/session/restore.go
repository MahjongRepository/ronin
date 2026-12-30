package session

import (
	"encoding/json"
	"errors"
	"fmt"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
	"github.com/MahjongRepository/ronin/backend/game/internal/messaging"
	"github.com/MahjongRepository/ronin/backend/game/internal/store"
	"github.com/MahjongRepository/ronin/backend/game/internal/wire"
)

const waitIDsSkippedByRestore = 1000

var errSavedParticipants = errors.New("the saved state is not of the game's players")

func (m *Manager) rebuild(saved store.SavedGame) (*game, error) {
	var g *game
	err := protect(func() (rebuildErr error) {
		g, rebuildErr = m.rebuiltGame(saved)
		return rebuildErr
	})
	if err != nil {
		return nil, fmt.Errorf("rebuild game %s: %w", saved.GameID, err)
	}

	m.registerRebuilt(g)
	m.wg.Go(g.run)
	return g, nil
}

func (m *Manager) rebuiltGame(saved store.SavedGame) (*game, error) {
	var start savedStart
	err := json.Unmarshal(saved.Start, &start)
	if err != nil {
		return nil, fmt.Errorf("decode the saved start: %w", err)
	}

	var state savedState
	err = json.Unmarshal(saved.State, &state)
	switch {
	case err != nil:
		return nil, fmt.Errorf("decode the saved state: %w", err)
	case len(state.Participants) != len(start.Players):
		return nil, errSavedParticipants
	case !m.runsBots(start.BotLevels):
		return nil, ErrBotLevel
	}

	g := newGame(m, saved.GameID, start.Players, start.BotLevels, start.Seating, start.Ruleset, start.Settings)
	g.lifecycle = lifecyclePlaying
	g.ticketExpiry = start.TicketsExpireAt
	g.seatAll(start.Seed)
	g.start, g.startRecorded = g.startRow(start.StartedAt), true
	g.observed = newObserverTimeline(g.startedGame(start.Seed))

	err = g.rerun(start.Seed, start.AbsentSeats, saved.Steps)
	if err != nil {
		return nil, err
	}

	g.published = g.engine
	g.wait, g.hasWait = waitOf(g.engine.Awaiting()), true
	g.saving = saving{on: true, nextSeq: len(saved.Steps)}
	g.restoreParticipants(state.Participants)
	return g, nil
}

func (g *game) rerun(seed engine.Seed, absentSeats []int, steps [][]byte) error {
	started, events, err := engine.NewGame(g.m.cfg.Setup(seed, g.ruleset))
	if err != nil {
		return fmt.Errorf("start the engine game: %w", err)
	}

	g.engine = started
	g.replay = messaging.NewReplayLog(seed, g.roster)
	_, err = g.recordReplay(events, 0)
	if err != nil {
		return err
	}

	for _, seat := range absentSeats {
		err = g.rerunSeatControl(seat, play.Some(wire.SeatControlAbsent))
		if err != nil {
			return err
		}
	}

	for seq, encoded := range steps {
		err = g.rerunStep(encoded)
		if err != nil {
			return fmt.Errorf("rerun saved step %d: %w", seq, err)
		}
	}

	return nil
}

func (g *game) rerunStep(encoded []byte) error {
	var step savedStep
	err := json.Unmarshal(encoded, &step)
	if err != nil {
		return err
	}

	var (
		next    engine.Game
		events  []play.Emitted
		refusal play.Option[play.Refusal]
	)
	switch step.Kind {
	case savedBegin:
		next, events, refusal = g.engine.Begin()
	case savedDeal:
		next, events, refusal = g.engine.DealNextRound()
	case savedAct:
		seat, ok := tile.NewSeat(step.Seat)
		if !ok {
			return fmt.Errorf("a saved action has no seat %d", step.Seat)
		}

		action, actionErr := step.Action.action()
		if actionErr != nil {
			return actionErr
		}

		next, events, refusal = g.engine.Act(seat, action)
	case savedSeatControl:
		return g.rerunSeatControl(step.Seat, step.StandIn)
	default:
		return fmt.Errorf("unknown kind %q", step.Kind)
	}

	if refusal.OK {
		return fmt.Errorf("%s refused: %s: %s", step.Kind, refusal.Value.Kind, refusal.Value.Code)
	}

	g.engine, g.firstTurnDue = next, step.Kind == savedBegin
	_, err = g.recordReplay(events, 0)
	return err
}

func (g *game) rerunSeatControl(index int, standIn play.Option[wire.SeatControlReason]) error {
	seat, ok := tile.NewSeat(index)
	p := g.atSeat(seat)
	if !ok || p == nil {
		return fmt.Errorf("a saved seat control names seat %d, no player's", index)
	}

	p.standIn = standIn
	return g.replay.AddSeatControl(seat, standIn)
}

func (g *game) restoreParticipants(saved []savedParticipant) {
	for i, p := range g.participants {
		p.timer.bank = saved[i].Bank
		p.decisionID = saved[i].WaitID + waitIDsSkippedByRestore
		p.claim = seatClaim{owner: saved[i].ClaimOwner, version: saved[i].ClaimVersion}
	}
}

func (m *Manager) registerRebuilt(g *game) {
	m.mu.Lock()
	defer m.mu.Unlock()

	l := &listing{
		game:            g,
		claims:          map[string]*seatClaim{},
		started:         play.Some(g.observed.started),
		ticketsExpireAt: g.ticketExpiry,
	}
	for _, p := range g.participants {
		claim := p.claim
		l.players = append(l.players, p.spec)
		l.claims[p.spec.Ticket] = &claim
	}

	m.registerLocked(l)
	m.observed[g.id] = &observerEntry{timeline: g.observed}
}
