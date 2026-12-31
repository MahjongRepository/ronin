package session

import (
	"github.com/MahjongRepository/ronin/backend/game/internal/engine"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
	"github.com/MahjongRepository/ronin/backend/game/internal/messaging"
	"github.com/MahjongRepository/ronin/backend/game/internal/store"
	"github.com/MahjongRepository/ronin/backend/game/internal/wire"
)

func (m *Manager) Reconnect(conn Connection, ticket string, claim play.Option[messaging.Claim]) {
	g, refused, registered := m.reconnecting(conn, ticket)
	switch {
	case !registered:
		return
	case refused.OK:
		sendSessionError(m.connLog(conn), conn, refused.Value.code, refused.Value.message)
		return
	}

	posted := g.postAndWait(func() {
		g.serve(conn, "reconnect failed", func() error { return g.reconnect(conn, ticket, claim) })
	})
	if !posted {
		sendSessionError(m.connLog(conn), conn, messaging.SessionReconnectRetryLater, "Game is stopping, retry shortly")
	}
}

const ticketExpired = "Game ticket expired"

const noLiveGame = "No live game for this ticket"

func (m *Manager) Resync(conn Connection) {
	g := m.boundGame(conn)
	if g == nil {
		return
	}

	g.postRouted(func() {
		g.serve(conn, "resync failed", func() error { return g.resync(conn) })
	})
}

func (g *game) reconnect(conn Connection, ticket string, claim play.Option[messaging.Claim]) error {
	if g.lifecycle == lifecyclePending {
		sendSessionError(g.m.connLog(conn), conn, messaging.SessionReconnectRetryLater, "Game has not started yet, retry shortly")
		return nil
	}

	if !g.active() {
		sendSessionError(g.m.connLog(conn), conn, messaging.SessionReconnectNoSession, noLiveGame)
		return nil
	}

	b := g.m.bindReconnecting(g, conn, ticket, claim)
	switch {
	case !b.registered:
		return nil
	case b.refused.OK:
		sendSessionError(g.m.connLog(conn), conn, b.refused.Value.code, b.refused.Value.message)
		return nil
	case b.fenced:
		g.closeFenced(b.participant, conn)
		return nil
	}

	if g.returning.waits() {
		return g.seatDuringReturnWait(b, conn)
	}

	p := b.participant
	if b.replaced != nil {
		g.closeReplaced(b, conn)
		return g.sendSeatState(p, conn)
	}

	err := g.takeSeatBack(p)
	if err != nil {
		return err
	}

	g.m.stats.reconnects.Add(1)
	g.logReturn(b, conn, logPlayerReconnected)
	return g.sendSeatState(p, conn)
}

func (g *game) takeSeatBack(p *participant) error {
	if g.holdsGameEnd() {
		return nil
	}

	backToHuman := play.Option[wire.SeatControlReason]{}
	g.saveSeatControl(p.seat, backToHuman)
	err := g.handOver(p, backToHuman)
	if err != nil {
		return err
	}

	if !g.hold.held() {
		g.takeBackDecision(p)
	}

	return nil
}

func (g *game) takeBackDecision(p *participant) {
	g.asked[p.seat.Index()].invalidate()
	if !g.wait.awaits(p.seat) {
		return
	}

	p.decisionID++
	if p.timer.suspended.OK {
		p.timer.resume(g.decisionTimerFired(p))
		return
	}

	g.startDecisionTimer(p)
}

func (g *game) resync(conn Connection) error {
	p := g.participantOf(conn)
	if p == nil {
		return nil
	}

	if g.lifecycle == lifecyclePending {
		sendSessionError(g.m.connLog(conn), conn, messaging.SessionGameNotStarted, "Game has not started yet")
		return nil
	}

	err := g.sendSeatState(p, conn)
	if err != nil {
		return err
	}

	g.m.stats.resyncs.Add(1)
	p.connLog(conn).Info("seat resynced")
	return nil
}

func (g *game) sendSeatState(p *participant, conn Connection) error {
	view := g.shownView(p.seat)
	var standIns [tile.MaxSeats]play.Option[wire.SeatControlReason]
	for _, other := range g.participants {
		standIns[other.seat.Index()] = other.standIn
	}

	standIns[p.seat.Index()] = play.Option[wire.SeatControlReason]{}
	snapshot, err := messaging.ReconnectionPayload(view.Record, g.roster, standIns, g.currentWallHash())
	if err != nil {
		return err
	}

	if g.options.Hints {
		snapshot = messaging.StampNoYakuWaits(snapshot, engine.NoYakuWaits(view.Record))
	}

	reconnected := messaging.GameReconnected(snapshot, p.decisionID, g.pausePart(p), g.timerSettings(p))
	if g.returning.waits() {
		reconnected = messaging.StampReturnWait(reconnected, g.returning.secondsLeft(g.clock.Now()))
	}

	err = send(conn, messaging.StampGameOptions(reconnected, g.optionsFor(p)))
	if err != nil {
		return err
	}

	if !view.Decision.OK {
		return nil
	}

	opening := g.openingOf(view)
	return send(conn, messaging.StampOpening(opening.Payload, p.decisionID, seconds(p.timer.pastBase()), p.timer.elapsed()))
}

func (g *game) pausePart(p *participant) play.Option[messaging.Pause] {
	if g.pause == nil {
		return play.Option[messaging.Pause]{}
	}

	part := messaging.Pause{Owed: g.pause.owes(p.seat)}
	if elapsed := p.timer.elapsed(); part.Owed && elapsed.OK {
		part.Timer = play.Some(messaging.PauseTimer{Elapsed: elapsed.Value, Timeout: seconds(g.pauseTimeout())})
	}

	return play.Some(part)
}

func (g *game) disconnected(p *participant, conn Connection, reason DropReason) error {
	if p.conn != conn {
		return nil
	}

	p.conn = nil
	now := g.clock.Now()
	p.leftAt, p.lost = play.Some(now), reason.losesPlayer()
	p.connLog(conn).Info("player left game", logDropReason, string(reason), logSilence, silenceMillis(conn, now))
	switch {
	case g.holdsGameEnd() && g.connectedCount() == 0:
		return g.showHeld()
	case g.holdsGameEnd(), g.returning.waits(), g.lifecycle != lifecyclePlaying:
		return nil
	}

	return g.releaseSeat(p)
}

func (g *game) releaseSeat(p *participant) error {
	p.timer.suspend()
	if g.connectedCount() == 0 && (g.ranked || g.leftByAll()) {
		waits, err := g.waitOutOutage(p)
		if err != nil || waits {
			return err
		}
	}

	if g.leftByAll() {
		g.endGame(endAbandoned, play.Option[store.Result]{})
		return nil
	}

	left := play.Some(wire.SeatControlLeft)
	g.saveSeatControl(p.seat, left)
	err := g.handOver(p, left)
	if err != nil {
		return err
	}

	g.playAIPlayers()
	return g.confirmPause(p.seat)
}

func (g *game) leftByAll() bool {
	needsAPlayer := g.testPlay || (len(g.botLevels) == 0 && !g.ranked)
	return needsAPlayer && g.connectedCount() == 0
}

func (g *game) handOver(p *participant, standIn play.Option[wire.SeatControlReason]) error {
	p.standIn = standIn
	if standIn.OK {
		g.m.stats.aiReplacements.Add(1)
	}

	if g.replay != nil {
		err := g.replay.AddSeatControl(p.seat, standIn)
		if err != nil {
			return err
		}
	}

	err := g.broadcastTo(g.othersThan(p), messaging.SeatControl(p.seat, standIn))
	if err != nil {
		return err
	}

	if !g.hold.held() {
		g.showObserversAll()
	}

	return nil
}
