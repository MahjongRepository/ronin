package session

import (
	"slices"
	"time"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
	"github.com/MahjongRepository/ronin/backend/game/internal/store"
	"github.com/MahjongRepository/ronin/backend/game/internal/wire"
)

const DefaultReturnWait = 10 * time.Minute

const outageSpread = time.Minute

type returnWait struct {
	awaited []*participant
	until   time.Time
	due     delayed
}

func (w *returnWait) waits() bool {
	return w.due.armed
}

func (w *returnWait) allBack() bool {
	return !slices.ContainsFunc(w.awaited, func(p *participant) bool { return p.conn == nil })
}

func (w *returnWait) secondsLeft(now time.Time) int {
	return int(max(0, w.until.Sub(now)) / time.Second)
}

func (g *game) resumeRebuilt(lastEvents []play.Emitted, returnBy time.Time) error {
	if g.wait.kind == waitGameOver {
		g.log.Info("restored game is already over")
		return g.completeGame(lastEvents, g.lazyTable())
	}

	return g.waitForReturn(returnBy)
}

func (g *game) waitForLostPlayers() error {
	lostSince := g.clock.Now().Add(-outageSpread)
	isLost := func(p *participant) bool { return p.lost && !p.leftAt.Value.Before(lostSince) }
	if g.testPlay || !slices.ContainsFunc(g.participants, isLost) {
		g.endGame(endAbandoned, play.Option[store.Result]{})
		return nil
	}

	g.freezeAsRebuilt()
	g.observed.freeze(g.clock.Now())
	err := g.handOverChangedSeats(func(p *participant) bool { return !isLost(p) })
	if err != nil {
		return err
	}

	return g.waitForReturn(g.clock.Now().Add(g.m.cfg.ReturnWait))
}

func (g *game) freezeAsRebuilt() {
	g.dropRequests()
	g.dropBotStickers()
	firstTurnPlayed := g.hold.held()
	g.hold.drop()
	g.pause = nil
	g.published = g.engine
	g.wait = waitOf(g.engine.Awaiting())
	for _, p := range g.participants {
		g.firstTurnDue = g.firstTurnDue || (p.timer.extra > 0 && !firstTurnPlayed)
		p.timer.refund()
	}
}

func (g *game) waitForReturn(returnBy time.Time) error {
	g.returning.until, g.returning.awaited = returnBy, nil
	for _, p := range g.participants {
		if !p.standIn.OK {
			g.returning.awaited = append(g.returning.awaited, p)
		}
	}

	if g.returning.allBack() {
		return g.releaseTable()
	}

	g.log.Info("game waits for its players", "awaited", len(g.returning.awaited))
	g.returning.due.arm(g.clock, returnBy.Sub(g.clock.Now()), func(token uint64) {
		g.post(func() {
			g.guard("return wait failed", func() error { return g.returnWaitDue(token) })
		})
	})

	return nil
}

func (g *game) returnWaitDue(token uint64) error {
	if !g.returning.due.claim(token) {
		return nil
	}

	return g.releaseTable()
}

func (g *game) seatDuringReturnWait(b seatBinding, conn Connection) error {
	g.saveProgress(nil)
	if b.replaced != nil {
		g.closeReplaced(b, conn)
	} else {
		g.m.stats.reconnects.Add(1)
		g.logReturn(b, conn, logPlayerReconnected)
	}

	err := g.sendSeatState(b.participant, conn)
	if err != nil || !g.returning.allBack() {
		return err
	}

	return g.releaseTable()
}

func (g *game) releaseTable() error {
	g.returning.due.cancel()
	g.observed.thaw(g.clock.Now())
	g.log.Info("game goes on after its wait", "connected", g.connectedCount())
	if g.leftByAll() {
		g.endGame(endAbandoned, play.Option[store.Result]{})
		return nil
	}

	err := g.handOverChangedSeats(func(p *participant) bool { return p.conn == nil })
	if err != nil {
		return err
	}

	g.showObserversAll()

	if len(g.wait.seats) > 0 {
		g.openWait(nil, g.wait)
		g.startWaitTimers()
	}

	for p := range g.connected() {
		err = g.sendSeatState(p, p.conn)
		if err != nil {
			return err
		}
	}

	switch g.wait.kind {
	case waitDealt:
		return g.begin(play.Option[tile.Seat]{})
	case waitRoundOver:
		return g.dealNextRound(play.Option[tile.Seat]{})
	case waitTurn, waitCall, waitGameOver:
	}

	g.playAIPlayers()
	return nil
}

func (g *game) handOverChangedSeats(isAway func(p *participant) bool) error {
	for _, p := range g.participants {
		var standIn play.Option[wire.SeatControlReason]
		switch away := isAway(p); {
		case away == p.standIn.OK:
			continue
		case away:
			standIn = play.Some(wire.SeatControlLeft)
		}

		g.saveSeatControl(p.seat, standIn)
		err := g.handOver(p, standIn)
		if err != nil {
			return err
		}
	}

	return nil
}
