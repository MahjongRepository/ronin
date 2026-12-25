package session

import (
	"time"

	"github.com/MahjongRepository/ronin/backend/game/internal/messaging"
)

const (
	logClientFroze  = "client froze"
	toldLateAfter   = 5 * time.Second
	beganTimeLayout = "2006-01-02T15:04:05.000Z07:00"
)

// LogFreeze logs the freeze conn's player reported. It answers nothing and changes no game: a
// connection holding no seat reports into the void.
func (m *Manager) LogFreeze(conn Connection, freeze messaging.FreezeMessage) {
	p, openedAt := m.boundSince(conn)
	if p == nil {
		return
	}

	beganAt := m.cfg.Clock.Now().Add(-freeze.EndedAgo - freeze.Duration)
	attrs := []any{"cause", string(freeze.Cause)}
	if freeze.Link.OK {
		attrs = append(attrs, "link", string(freeze.Link.Value))
	}

	attrs = append(attrs,
		"began_at", beganAt.UTC().Format(beganTimeLayout),
		"duration_ms", freeze.Duration.Milliseconds(),
		"outcome", string(freeze.Outcome),
		"ended_ago_ms", freeze.EndedAgo.Milliseconds(),
		"told_late", freeze.EndedAgo > toldLateAfter,
		"on_earlier_connection", beganAt.Before(openedAt),
		"omitted", freeze.Omitted)
	p.game.post(func() { p.connLog(conn).Info(logClientFroze, attrs...) })
}

func (m *Manager) boundSince(conn Connection) (bound *participant, openedAt time.Time) {
	m.mu.Lock()
	defer m.mu.Unlock()

	entry := m.registeredLocked(conn)
	if entry == nil {
		return nil, time.Time{}
	}

	return entry.bound, entry.openedAt
}
