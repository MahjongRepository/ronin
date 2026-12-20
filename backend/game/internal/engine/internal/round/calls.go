package round

import (
	"slices"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
)

// CallPrompt is the call prompt on a discard, or on a kan a chankan may rob: who may call the tile
// and how, who still owes an answer and what they answered.
type CallPrompt struct {
	tile       tile.TileID
	from       tile.Seat
	source     play.CallSource
	ronCallers []tile.Seat
	meldOffers [tile.MaxSeats][]play.Action
	pending    []tile.Seat
	rons       []tile.Seat
	meldCalls  []seatCall
}

type seatCall struct {
	seat tile.Seat
	call play.MeldCall
}

func newCallPrompt(
	id tile.TileID, from tile.Seat, ronCallers []tile.Seat, meldOffers [tile.MaxSeats][]play.Action,
	table tile.Table,
) CallPrompt {
	callers := slices.Clone(ronCallers)
	slices.SortFunc(callers, func(a, b tile.Seat) int { return table.Distance(a, from) - table.Distance(b, from) })
	var pending []tile.Seat
	for seat := range table.Seats() {
		if slices.Contains(callers, seat) || len(meldOffers[seat.Index()]) > 0 {
			pending = append(pending, seat)
		}
	}

	return CallPrompt{
		tile:       id,
		from:       from,
		source:     play.SourceDiscard,
		ronCallers: callers,
		meldOffers: meldOffers,
		pending:    pending,
	}
}

func newChankanPrompt(
	id tile.TileID, from tile.Seat, kind play.KanKind, robbers []tile.Seat, table tile.Table,
) CallPrompt {
	prompt := newCallPrompt(id, from, robbers, [tile.MaxSeats][]play.Action{}, table)
	prompt.source = play.SourceAddedKan
	if kind == play.KanClosed {
		prompt.source = play.SourceClosedKan
	}

	return prompt
}

// Source returns what the prompt offers its tile from.
func (p CallPrompt) Source() play.CallSource {
	return p.source
}

func (p CallPrompt) robbedKan() play.Option[play.KanKind] {
	switch p.source {
	case play.SourceAddedKan:
		return play.Some(play.KanAdded)
	case play.SourceClosedKan:
		return play.Some(play.KanClosed)
	case play.SourceDiscard:
	}

	return play.Option[play.KanKind]{}
}

// Tile returns the tile the prompt offers.
func (p CallPrompt) Tile() tile.TileID {
	return p.tile
}

// From returns the seat whose discard or kan the prompt is on.
func (p CallPrompt) From() tile.Seat {
	return p.from
}

// Pending returns the seats still to answer, in seat order.
func (p CallPrompt) Pending() []tile.Seat {
	return slices.Clone(p.pending)
}

// IsPending reports whether seat still owes an answer.
func (p CallPrompt) IsPending(seat tile.Seat) bool {
	return slices.Contains(p.pending, seat)
}

func (p CallPrompt) canRon(seat tile.Seat) bool {
	return slices.Contains(p.ronCallers, seat)
}

func (p CallPrompt) isCaller(seat tile.Seat) bool {
	return p.canRon(seat) || len(p.meldOffers[seat.Index()]) > 0
}

// Offers returns every answer the prompt offers seat: ron, its meld calls (an open kan, one pon
// per look, then one chi per shape), then pass; none for a seat it does not call on.
func (p CallPrompt) Offers(seat tile.Seat) []play.Action {
	if !p.isCaller(seat) {
		return nil
	}

	var offers []play.Action
	if p.canRon(seat) {
		offers = append(offers, play.RonAction())
	}

	offers = append(offers, p.meldOffers[seat.Index()]...)
	return append(offers, play.PassAction())
}

func (p CallPrompt) hasAnswered(seat tile.Seat) bool {
	return p.isCaller(seat) && !p.IsPending(seat)
}

func (p *CallPrompt) recordAnswer(seat tile.Seat, action play.Action) {
	held, _ := action.Held()
	switch action.Kind() {
	case play.ActionRon:
		p.rons = appendTo(p.rons, seat)
	case play.ActionPon:
		p.meldCalls = appendTo(p.meldCalls, seatCall{seat, play.PonCall{Held: held}})
	case play.ActionChi:
		p.meldCalls = appendTo(p.meldCalls, seatCall{seat, play.ChiCall{Held: held}})
	case play.ActionKan:
		p.meldCalls = appendTo(p.meldCalls, seatCall{seat, play.OpenKanCall{}})
	case play.ActionPass, play.ActionDiscard, play.ActionRiichi, play.ActionTsumo, play.ActionKyuushu:
	}

	var pending []tile.Seat
	for _, other := range p.pending {
		if other != seat {
			pending = append(pending, other)
		}
	}

	p.pending = pending
}

func (p CallPrompt) isSettled() bool {
	return !slices.ContainsFunc(p.pending, p.Decides)
}

// Decides reports whether seat's answer can still change the call's outcome: a ron always can, and
// a meld only while no claim outranks it.
func (p CallPrompt) Decides(seat tile.Seat) bool {
	if p.canRon(seat) {
		return true
	}

	if len(p.rons) > 0 {
		return false
	}

	claimed, ok := p.winningMeld()
	if !ok {
		return true
	}

	if _, isChi := claimed.call.(play.ChiCall); !isChi {
		return false
	}

	return slices.ContainsFunc(p.meldOffers[seat.Index()], func(offered play.Action) bool {
		return offered.Kind() != play.ActionChi
	})
}

func (p CallPrompt) declaredRons() []tile.Seat {
	var rons []tile.Seat
	for _, seat := range p.ronCallers {
		if slices.Contains(p.rons, seat) {
			rons = append(rons, seat)
		}
	}

	return rons
}

func (p CallPrompt) winningMeld() (seatCall, bool) {
	for _, declared := range p.meldCalls {
		if _, isChi := declared.call.(play.ChiCall); !isChi {
			return declared, true
		}
	}

	if len(p.meldCalls) == 0 {
		return seatCall{}, false
	}

	return p.meldCalls[0], true
}
