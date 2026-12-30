package session

import (
	"encoding/json"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
	"github.com/MahjongRepository/ronin/backend/game/internal/store"
	"github.com/MahjongRepository/ronin/backend/game/internal/wire"
)

type saving struct {
	on      bool
	nextSeq int
	queued  []savedStep
}

func (g *game) saveStart(seed engine.Seed) {
	if g.m.cfg.Build == "" || g.testPlay {
		return
	}

	err := g.writeStart(seed)
	if err != nil {
		g.stopSaving(err)
		return
	}

	g.saving.on = true
}

func (g *game) writeStart(seed engine.Seed) error {
	saved := savedStart{
		Seed:            seed,
		Ruleset:         g.ruleset,
		BotLevels:       g.botLevels,
		BotCharacters:   g.botCharacters,
		Seating:         g.seating,
		Settings:        g.settings,
		StartedAt:       g.start.StartedAt,
		TicketsExpireAt: g.ticketExpiry,
	}
	for _, p := range g.participants {
		saved.Players = append(saved.Players, p.spec)
		if p.conn == nil {
			saved.AbsentSeats = append(saved.AbsentSeats, p.seat.Index())
		}
	}

	start, err := json.Marshal(saved)
	if err != nil {
		return err
	}

	state, err := json.Marshal(g.stateToSave())
	if err != nil {
		return err
	}

	return g.m.cfg.LiveGames.Save(g.m.storeCtx, store.LiveGame{
		GameID: g.id, Build: g.m.cfg.Build, Start: start, State: state,
	})
}

func (g *game) stateToSave() savedState {
	state := savedState{Participants: make([]savedParticipant, 0, len(g.participants))}
	for _, p := range g.participants {
		state.Participants = append(state.Participants, savedParticipant{
			Bank:         p.timer.bank,
			WaitID:       p.decisionID,
			ClaimOwner:   p.claim.owner,
			ClaimVersion: p.claim.version,
		})
	}

	return state
}

func (g *game) queueStep(step savedStep) {
	if g.saving.on {
		g.saving.queued = append(g.saving.queued, step)
	}
}

func (g *game) queueAct(seat tile.Seat, action play.Action) {
	g.queueStep(savedStep{Kind: savedAct, Seat: seat.Index(), Action: savedActionOf(action)})
}

func (g *game) saveSeatControl(seat tile.Seat, standIn play.Option[wire.SeatControlReason]) {
	g.queueStep(savedStep{Kind: savedSeatControl, Seat: seat.Index(), StandIn: standIn})
	g.saveProgress(nil)
}

func (g *game) saveProgress(events []play.Emitted) {
	if !g.saving.on {
		return
	}

	state := g.stateToSave()
	if holdsDeal(events) {
		for i := range state.Participants {
			state.Participants[i].Bank = g.timing.InitialBank
		}
	}

	err := g.writeQueued(state)
	if err != nil {
		g.stopSaving(err)
		return
	}

	g.saving.nextSeq += len(g.saving.queued)
	g.saving.queued = nil
}

func (g *game) writeQueued(state savedState) error {
	steps := make([][]byte, 0, len(g.saving.queued))
	for _, queued := range g.saving.queued {
		step, err := json.Marshal(queued)
		if err != nil {
			return err
		}

		steps = append(steps, step)
	}

	encoded, err := json.Marshal(state)
	if err != nil {
		return err
	}

	return g.m.cfg.LiveGames.Append(g.m.storeCtx, g.id, g.saving.nextSeq, steps, encoded)
}

func (g *game) dropSaved() {
	if !g.saving.on {
		return
	}

	err := g.m.cfg.LiveGames.Drop(g.m.storeCtx, g.id)
	if err != nil {
		g.log.Warn("saved rows of a finished game are left for the next start to drop", "error", err)
	}
}

func (g *game) stopSaving(cause error) {
	g.saving = saving{}
	dropErr := retryStoreWrite(g.m.storeCtx, g.clock, func() error {
		return g.m.cfg.LiveGames.Drop(g.m.storeCtx, g.id)
	})
	g.log.Error(logGameUnsaved, "error", cause, "saved_rows_dropped", dropErr == nil, "drop_error", dropErr)
}
