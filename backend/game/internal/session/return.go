package session

import "github.com/MahjongRepository/ronin/backend/game/internal/engine/play"

type unattended struct {
	moves       int
	callsPassed int
}

func (u *unattended) count(action play.Action) {
	if action.Kind() == play.ActionPass {
		u.callsPassed++
		return
	}

	u.moves++
}

// logReturn logs the player taking the seat in b on conn, with what timeouts and the AI player did
// for the seat since the player last acted or returned, and starts that count over.
func (g *game) logReturn(b seatBinding, conn Connection, message string, attrs ...any) {
	p := b.participant
	attrs = append(attrs, "claimant", string(b.claimant))
	if b.replaced == nil && p.leftAt.OK {
		attrs = append(attrs, "away_ms", g.clock.Now().Sub(p.leftAt.Value).Milliseconds())
	}

	attrs = append(attrs, "moves_made", p.unattended.moves, "calls_passed", p.unattended.callsPassed)
	p.connLog(conn).Info(message, attrs...)
	p.unattended = unattended{}
}
