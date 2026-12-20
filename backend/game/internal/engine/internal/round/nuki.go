package round

import (
	"slices"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine/internal/offer"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
)

type northsAside struct {
	tiles [tile.CopiesPerKind]tile.TileID
	count uint8
}

func (n *northsAside) view() []tile.TileID {
	return n.tiles[:n.count:n.count]
}

func (n *northsAside) push(north tile.TileID) {
	n.tiles[n.count] = north
	n.count++
}

func (r *Round) Norths(seat tile.Seat) []tile.TileID {
	return slices.Clone(r.norths[seat.Index()].view())
}

func (r *Round) nukiOffers(seat tile.Seat) []play.Action {
	if !r.drawn.OK {
		return nil
	}

	return offer.NukiOffers(r.hand(seat), r.drawn.Value, r.InRiichi(seat), r.LiveTiles(), r.ruleset)
}

func (r *Round) DeclareNuki(seat tile.Seat, north tile.TileID) (Transition, play.Option[play.Refusal]) {
	if !slices.Contains(r.nukiOffers(seat), play.NukiAction(north)) {
		return Transition{}, notOffered(play.CodeNotOffered)
	}

	r.hands[seat.Index()].keep(func(held tile.TileID) bool { return held != north })
	r.norths[seat.Index()].push(north)
	r.drawn = play.Option[tile.TileID]{}

	events := []play.Emitted{toAll(play.NukiDeclared{Seat: seat, Tile: north})}
	if r.openNukiPrompt(seat, north) {
		return playing(events), play.Option[play.Refusal]{}
	}

	return r.standNuki(seat, events), play.Option[play.Refusal]{}
}

func (r *Round) openNukiPrompt(from tile.Seat, north tile.TileID) bool {
	callers := r.ronCallers(from, north, play.SourceNuki)
	if len(callers) == 0 {
		return false
	}

	prompt := newCallPrompt(north, from, callers, [tile.MaxSeats][]play.Action{}, r.table())
	prompt.source = play.SourceNuki
	r.prompt = play.Some(prompt)
	return true
}

func (r *Round) standNuki(seat tile.Seat, events []play.Emitted) Transition {
	if r.isFourKans() {
		return ended(events, play.Abortive{Kind: play.FourKans{}})
	}

	r.endEveryIppatsu()
	events = append(events, doraRevealed(r.wall.RevealPendingDora())...)
	return playing(r.appendDrawEvents(events, seat, r.drawRinshan(seat), rinshanDraw))
}
