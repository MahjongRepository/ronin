package session

import (
	"time"

	"github.com/MahjongRepository/ronin/backend/game_v2/internal/messaging"
	"github.com/MahjongRepository/ronin/backend/game_v2/internal/wire"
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
	if g.lifecycle != lifecyclePlaying || g.holdsGameEnd() || now.Before(p.stickerReadyAt) {
		p.log.Debug("sticker dropped", "sticker", sticker)
		return nil
	}

	character := wire.CharacterYuki
	if p.spec.Character.OK {
		character = p.spec.Character.Value
	}

	if !wire.IsKnownSticker(character, sticker) {
		sendSessionError(p.log, conn, messaging.SessionInvalidMessage, "Unknown sticker")
		return nil
	}

	p.stickerReadyAt = now.Add(stickerCooldown)
	err := g.broadcast(messaging.Sticker(p.seat, character, sticker))
	if err != nil {
		return err
	}

	if g.replay != nil {
		g.observed.annotate(ObservedSticker{Seat: p.seat, Character: character, Sticker: sticker}, now)
	}

	return nil
}
