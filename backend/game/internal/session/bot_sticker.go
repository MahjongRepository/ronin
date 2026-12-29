package session

import (
	"math/rand/v2"
	"time"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
	"github.com/MahjongRepository/ronin/backend/internal/character"
)

const (
	botStickersPerGame  = 3
	botStickerChance    = 0.02
	botStickerEarliest  = 1500 * time.Millisecond
	botStickerLatest    = 5 * time.Second
	botStickerCharacter = character.Yuki
)

type botStickers struct {
	due     delayed
	sent    int
	readyAt time.Time
}

// RandomBotSticker returns how long after a bot's discard its sticker follows, absent for most
// discards. It is safe for concurrent use and independent of every game's seed.
func RandomBotSticker() play.Option[time.Duration] {
	if rand.Float64() >= botStickerChance {
		return play.Option[time.Duration]{}
	}

	return play.Some(botStickerEarliest + rand.N(botStickerLatest-botStickerEarliest))
}

func (g *game) planBotSticker(seat tile.Seat, action play.Action) {
	plan := &g.botStickers[seat.Index()]
	discards := action.Kind() == play.ActionDiscard || action.Kind() == play.ActionRiichi
	switch {
	case g.m.cfg.BotSticker == nil || !discards || !g.isThinkingBot(seat) || g.timing.BaseTurn <= turboBaseTurn:
		return
	case plan.due.armed || plan.sent == botStickersPerGame:
		return
	}

	after := g.m.cfg.BotSticker()
	if !after.OK || g.clock.Now().Add(after.Value).Before(plan.readyAt) {
		return
	}

	plan.due.arm(g.clock, after.Value, func(token uint64) {
		g.post(func() {
			g.guard("bot sticker failed", func() error { return g.botStickerDue(seat, token) })
		})
	})
}

func (g *game) botStickerDue(seat tile.Seat, token uint64) error {
	plan := &g.botStickers[seat.Index()]
	if !plan.due.claim(token) || g.holdsGameEnd() {
		return nil
	}

	sticker := 1
	if pick := g.m.cfg.Pick; pick != nil {
		sticker += pick(character.StickerCount(botStickerCharacter))
	}

	plan.sent++
	plan.readyAt = g.clock.Now().Add(stickerCooldown)
	return g.showSticker(seat, botStickerCharacter, sticker)
}

func (g *game) dropBotStickers() {
	for i := range g.botStickers {
		g.botStickers[i].due.cancel()
	}
}
