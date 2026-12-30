package session

import (
	"time"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
	"github.com/MahjongRepository/ronin/backend/game/internal/messaging"
	"github.com/MahjongRepository/ronin/backend/internal/character"
)

const stickerCooldown = 9 * time.Second

func (m *Manager) Sticker(conn Connection, sticker int) {
	g := m.boundGame(conn)
	if g == nil {
		return
	}

	g.postRouted(func() {
		g.serve(conn, "sticker failed", func() error { return g.sticker(conn, sticker) })
	})
}

func (g *game) sticker(conn Connection, sticker int) error {
	p := g.participantOf(conn)
	if p == nil {
		return nil
	}

	now := g.clock.Now()
	if g.lifecycle != lifecyclePlaying || g.returning.waits() || now.Before(p.stickerReadyAt) {
		p.log.Debug("sticker dropped", "sticker", sticker)
		return nil
	}

	shown := g.characterAt(p.seat)
	if !character.IsKnownSticker(shown, sticker) {
		sendSessionError(p.connLog(conn), conn, messaging.SessionInvalidMessage, "Unknown sticker")
		return nil
	}

	p.stickerReadyAt = now.Add(stickerCooldown)
	return g.showSticker(p.seat, shown, sticker)
}

func (g *game) characterAt(seat tile.Seat) character.ID {
	return settingOr(g.roster.Characters[seat.Index()], character.Yuki)
}

func (g *game) showSticker(seat tile.Seat, shown character.ID, sticker int) error {
	err := g.broadcast(messaging.Sticker(seat, shown, sticker))
	if err != nil {
		return err
	}

	if g.replay != nil {
		g.observed.annotate(ObservedSticker{Seat: seat, Character: shown, Sticker: sticker}, g.clock.Now())
	}

	return nil
}
