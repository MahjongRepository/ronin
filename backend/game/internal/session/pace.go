package session

import (
	"slices"
	"time"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
)

func (g *game) pauseTimeout() time.Duration {
	if g.pause.startsGame {
		return g.timing.GameStartConfirm
	}

	return g.timing.RoundAdvance * time.Duration(g.pause.resultsShown)
}

func (g *game) stopTimerAt(seat tile.Seat) {
	if p := g.atSeat(seat); p != nil {
		p.timer.stop()
	}
}

func (g *game) startWaitTimers() {
	for p := range g.connected() {
		switch {
		case g.pause != nil && g.pause.owes(p.seat):
			p.timer.startFixed(g.pauseTimeout(), g.timerFired(p, timeoutPause))
		case g.pause != nil || !g.wait.awaits(p.seat):
		default:
			g.startDecisionTimer(p)
		}
	}
}

func (g *game) startDecisionTimer(p *participant) {
	p.timer.startDecision(g.decisionTimerFired(p))
}

func (g *game) decisionTimerFired(p *participant) func(token uint64) {
	kind := timeoutMeld
	if g.wait.kind == waitTurn {
		kind = timeoutTurn
	}

	return g.timerFired(p, kind)
}

func (g *game) timerFired(p *participant, kind timeoutKind) func(token uint64) {
	reason := timeoutFailure(kind)
	return func(token uint64) {
		g.post(func() {
			g.guard(reason, func() error { return g.timedOut(p, kind, token) })
		})
	}
}

func timeoutFailure(kind timeoutKind) string {
	switch kind {
	case timeoutTurn:
		return "turn timeout failed"
	case timeoutMeld:
		return "meld timeout failed"
	case timeoutPause:
	}

	return "round_advance timeout failed"
}

func (g *game) timedOut(p *participant, kind timeoutKind, token uint64) error {
	if !p.timer.running.claim(token) {
		return nil
	}

	if kind == timeoutPause {
		err := g.confirmPause(p.seat)
		if err != nil {
			return err
		}

		g.m.stats.roundAdvanceTimeouts.Add(1)
		return nil
	}

	decision, ok := g.engine.Decision(p.seat)
	if !ok {
		return errNoDefault
	}

	action := unansweredAction(decision, g.m.cfg.Pick)
	message, counter := logTurnTimeout, &g.m.stats.turnTimeouts
	if kind == timeoutMeld {
		message, counter = logMeldTimeout, &g.m.stats.meldTimeouts
	}

	p.log.Info(message, "action", actionName(action))
	g.recordTimeout(p.seat)
	events, err := g.requireAct(p.seat, action)
	if err != nil {
		return err
	}

	p.unattended.count(action)

	counter.Add(1)
	expired := p.decisionID
	err = g.followEngine(events, play.Some(p.seat))
	if err != nil || kind != timeoutMeld {
		return err
	}

	_, open := g.engine.Awaiting().(play.AwaitingCall)
	promptStaysUp := open || g.hold.held()
	return closeCallOf(p, expired, promptStaysUp)
}

func (g *game) confirmPause(seat tile.Seat) error {
	if g.pause == nil || !g.pause.owes(seat) {
		return nil
	}

	g.stopTimerAt(seat)
	g.pause.owing[seat.Index()] = false
	if g.pause.anyOwing() {
		return nil
	}

	ended := *g.pause
	g.pause = nil
	if ended.startsGame {
		return g.begin(play.Some(seat))
	}

	return g.dealNextRound(play.Some(seat))
}

func (g *game) dealNextRound(actor play.Option[tile.Seat]) error {
	next, deal, refusal := g.engine.DealNextRound()
	if refusal.OK {
		return errRefusedDeal
	}

	g.queueStep(savedStep{Kind: savedDeal})
	if _, dealt := next.Awaiting().(play.AwaitingDealt); !dealt {
		g.engine = next
		return g.followEngine(deal, actor)
	}

	next, firstDraw, refusal := next.Begin()
	if refusal.OK {
		return errRefusedBegin
	}

	g.queueStep(savedStep{Kind: savedBegin})
	g.engine, g.firstTurnDue = next, true
	return g.followEngine(slices.Concat(deal, firstDraw), actor)
}
