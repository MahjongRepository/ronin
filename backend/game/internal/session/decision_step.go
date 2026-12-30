package session

import (
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
	"github.com/MahjongRepository/ronin/backend/game/internal/messaging"
)

func (m *Manager) DecisionStep(conn Connection, waitID int) {
	g := m.boundGame(conn)
	if g == nil {
		return
	}

	g.postRouted(func() {
		g.serve(conn, "decision step failed", func() error { return g.decisionStep(conn, waitID) })
	})
}

func (g *game) decisionStep(conn Connection, waitID int) error {
	p := g.participantOf(conn)
	if p == nil {
		return nil
	}

	if !g.awaitsSecondStep(p, waitID) || !p.timer.startSecondStep(g.decisionTimerFired(p)) {
		p.log.Debug("decision step dropped", "wait_id", waitID)
		return nil
	}

	return send(conn, messaging.DecisionStep(p.decisionID, seconds(p.timer.pastBase())))
}

func (g *game) awaitsSecondStep(p *participant, waitID int) bool {
	if g.lifecycle != lifecyclePlaying || g.returning.waits() || g.hold.held() || !g.wait.awaits(p.seat) || waitID != p.decisionID {
		return false
	}

	decision, ok := g.engine.Decision(p.seat)
	return ok && hasSecondStep(decision)
}

func hasSecondStep(decision play.Decision) bool {
	offered := map[play.ActionKind]int{}
	for _, action := range decision.Legal {
		offered[action.Kind()]++
	}

	return offered[play.ActionRiichi] > 0 ||
		offered[play.ActionPon] > 1 || offered[play.ActionChi] > 1 || offered[play.ActionKan] > 1
}
