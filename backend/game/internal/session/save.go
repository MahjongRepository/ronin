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
}

func (g *game) saveStart(seed engine.Seed) {
	if g.m.cfg.LiveGames == nil || g.testPlay {
		return
	}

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
	if err == nil {
		err = g.m.cfg.LiveGames.Save(g.m.storeCtx, store.LiveGame{GameID: g.id, Build: g.m.cfg.Build, Start: start})
	}
	if err != nil {
		g.log.Error(logGameUnsaved, "error", err)
		return
	}

	g.saving.on = true
}

func (g *game) saveStep(step savedStep) {
	if !g.saving.on {
		return
	}

	encoded, err := json.Marshal(step)
	if err == nil {
		err = g.m.cfg.LiveGames.Append(g.m.storeCtx, g.id, g.saving.nextSeq, encoded)
	}
	if err != nil {
		g.saving.on = false
		g.log.Error(logGameUnsaved, "error", err)
		g.dropSaved()
		return
	}

	g.saving.nextSeq++
}

func (g *game) saveAct(seat tile.Seat, action play.Action) {
	g.saveStep(savedStep{Kind: savedAct, Seat: seat.Index(), Action: savedActionOf(action)})
}

func (g *game) saveSeatControl(seat tile.Seat, standIn play.Option[wire.SeatControlReason]) {
	g.saveStep(savedStep{Kind: savedSeatControl, Seat: seat.Index(), StandIn: standIn})
}

func (g *game) dropSaved() {
	if g.m.cfg.LiveGames == nil || g.testPlay {
		return
	}

	err := g.m.cfg.LiveGames.Drop(g.m.storeCtx, g.id)
	if err != nil {
		g.log.Warn("saved rows of a finished game are left for the next start to drop", "error", err)
	}
}
