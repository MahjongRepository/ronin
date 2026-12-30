package session

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
	"github.com/MahjongRepository/ronin/backend/game/internal/messaging"
	"github.com/MahjongRepository/ronin/backend/game/internal/store"
	"github.com/MahjongRepository/ronin/backend/game/internal/wire"
)

const waitIDsSkippedByRestore = 1000

var (
	errSavedParticipants = errors.New("the saved state is not of the game's players")
	errNotSaved          = errors.New("the game has no saved rows")
)

// Restore puts the saved games of this build back in play, each waiting for its players, and returns their
// ids. A game that cannot be rebuilt is logged and left out.
func (m *Manager) Restore(ctx context.Context) (restored []string, err error) {
	if m.cfg.Build == "" {
		return nil, nil
	}

	unfinished, err := m.cfg.DB.UnfinishedGames(ctx)
	if err != nil {
		return nil, err
	}

	games, err := m.cfg.LiveGames.Saved(ctx, m.cfg.Build, unfinished)
	if err != nil {
		return nil, err
	}

	returnBy := m.cfg.Clock.Now().Add(m.cfg.ReturnWait)
	for _, saved := range games {
		rebuildErr := m.rebuild(saved, returnBy)
		if rebuildErr != nil {
			m.log.Error("saved game cannot be restored", "game_id", saved.GameID, "error", rebuildErr)
			continue
		}

		restored = append(restored, saved.GameID)
	}

	err = m.cfg.LiveGames.DropExcept(ctx, restored)
	if err != nil {
		return nil, err
	}

	return restored, nil
}

func (m *Manager) reload(g *game) error {
	if !g.saving.on {
		return errNotSaved
	}

	games, err := m.cfg.LiveGames.Saved(m.storeCtx, m.cfg.Build, []string{g.id})
	switch {
	case err != nil:
		return err
	case len(games) == 0:
		return errNotSaved
	}

	err = m.rebuild(games[0], m.cfg.Clock.Now().Add(m.cfg.ReturnWait))
	if err != nil {
		return err
	}

	g.observed.replace()
	return nil
}

func (m *Manager) rebuild(saved store.SavedGame, returnBy time.Time) error {
	var (
		g          *game
		lastEvents []play.Emitted
	)
	err := protect(func() (rebuildErr error) {
		g, lastEvents, rebuildErr = m.rebuiltGame(saved, returnBy)
		return rebuildErr
	})
	if err != nil {
		return err
	}

	if !m.registerRebuilt(g) {
		return nil
	}

	g.guard("resume of a restored game failed", func() error { return g.resumeRebuilt(lastEvents, returnBy) })
	m.wg.Go(g.run)
	return nil
}

func (m *Manager) rebuiltGame(
	saved store.SavedGame, returnBy time.Time,
) (g *game, lastEvents []play.Emitted, err error) {
	var start savedStart
	err = json.Unmarshal(saved.Start, &start)
	if err != nil {
		return nil, nil, fmt.Errorf("decode the saved start: %w", err)
	}

	var state savedState
	err = json.Unmarshal(saved.State, &state)
	switch {
	case err != nil:
		return nil, nil, fmt.Errorf("decode the saved state: %w", err)
	case len(state.Participants) != len(start.Players):
		return nil, nil, errSavedParticipants
	case len(start.BotCharacters) != len(start.BotLevels):
		return nil, nil, errSavedParticipants
	case !m.runsBots(start.BotLevels):
		return nil, nil, ErrBotLevel
	}

	g = newGame(m, saved.GameID, start.Players, start.BotLevels, start.Seating, start.Ruleset, start.Settings)
	g.lifecycle = lifecyclePlaying
	g.ticketExpiry = start.TicketsExpireAt
	g.botCharacters = start.BotCharacters
	g.seatAll(start.Seed)
	g.start, g.startRecorded = g.startRow(start.StartedAt), true
	g.observed = newObserverTimeline(g.startedGame(start.Seed))
	g.observed.returnBy = play.Some(returnBy)

	lastEvents, err = g.rerun(start.Seed, start.AbsentSeats, saved.Steps)
	if err != nil {
		return nil, nil, err
	}

	g.published = g.engine
	g.wait, g.hasWait = waitOf(g.engine.Awaiting()), true
	g.saving = saving{on: true, nextSeq: len(saved.Steps)}
	g.restoreParticipants(state.Participants)
	return g, lastEvents, nil
}

func (g *game) rerun(seed engine.Seed, absentSeats []int, steps [][]byte) (lastEvents []play.Emitted, err error) {
	started, events, err := engine.NewGame(g.m.cfg.Setup(seed, g.ruleset))
	if err != nil {
		return nil, fmt.Errorf("start the engine game: %w", err)
	}

	g.engine = started
	g.replay = messaging.NewReplayLog(seed, g.roster)
	_, err = g.recordReplay(events, 0)
	if err != nil {
		return nil, err
	}

	for _, seat := range absentSeats {
		err = g.rerunSeatControl(seat, play.Some(wire.SeatControlAbsent))
		if err != nil {
			return nil, err
		}
	}

	for seq, encoded := range steps {
		lastEvents, err = g.rerunStep(encoded)
		if err != nil {
			return nil, fmt.Errorf("rerun saved step %d: %w", seq, err)
		}
	}

	return lastEvents, nil
}

func (g *game) rerunStep(encoded []byte) ([]play.Emitted, error) {
	var step savedStep
	err := json.Unmarshal(encoded, &step)
	if err != nil {
		return nil, err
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
			return nil, fmt.Errorf("a saved action has no seat %d", step.Seat)
		}

		action, actionErr := step.Action.action()
		if actionErr != nil {
			return nil, actionErr
		}

		next, events, refusal = g.engine.Act(seat, action)
	case savedSeatControl:
		return nil, g.rerunSeatControl(step.Seat, step.StandIn)
	default:
		return nil, fmt.Errorf("unknown kind %q", step.Kind)
	}

	if refusal.OK {
		return nil, fmt.Errorf("%s refused: %s: %s", step.Kind, refusal.Value.Kind, refusal.Value.Code)
	}

	g.engine, g.firstTurnDue = next, step.Kind == savedBegin
	_, err = g.recordReplay(events, 0)
	return events, err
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

func (m *Manager) registerRebuilt(g *game) (registered bool) {
	m.mu.Lock()
	defer m.mu.Unlock()

	if m.closed {
		return false
	}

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

	if replaced := m.games[g.id]; replaced != nil {
		l.claims = replaced.claims
	}

	m.registerLocked(l)
	m.observed[g.id] = &observerEntry{timeline: g.observed}
	return true
}
