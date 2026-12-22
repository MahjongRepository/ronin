package round

import (
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/internal/hand"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/internal/offer"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
)

const drawnHandRemainder = 2

// ShownFuriten returns the furiten seat was last shown.
func (r *Round) ShownFuriten(seat tile.Seat) bool {
	return r.furiten[seat.Index()].Shown
}

func (r *Round) declineRon(seat tile.Seat) {
	i := seat.Index()
	r.furiten[i] = r.furiten[i].DeclineRon(r.InRiichi(seat))
}

func (r *Round) waits(seat tile.Seat) tile.Kinds {
	held := &r.hands[seat.Index()]
	if !held.waitsUntilHandMoves.OK {
		held.waitsUntilHandMoves = play.Some(hand.Waits(countsOf(held.view()), countsOf(r.meldedTiles(seat))))
	}

	return held.waitsUntilHandMoves.Value
}

func (r *Round) shownFuriten(seat tile.Seat) bool {
	i := seat.Index()
	furiten, river := r.furiten[i], r.rivers[i]
	if furiten.BlocksRon() {
		return true
	}

	if r.hands[i].count%3 != drawnHandRemainder {
		return len(river) > 0 && offer.IsDiscardFuriten(r.waits(seat), river)
	}

	if !r.rinshan {
		return furiten.Shown
	}

	return len(river) > 0 && offer.IsDiscardFuriten(r.waitsBeforeDraw(seat), river)
}

func (r *Round) waitsBeforeDraw(seat tile.Seat) tile.Kinds {
	held := countsOf(r.hand(seat))
	settled, _ := held.WithoutOne(r.drawn.Value.Kind())
	return hand.Waits(settled, countsOf(r.meldedTiles(seat)))
}

func (r *Round) endsOnceItsPromptPasses() bool {
	if !r.prompt.OK {
		return false
	}

	switch r.prompt.Value.source {
	case play.SourceAddedKan, play.SourceClosedKan:
		return false
	case play.SourceNuki:
		return r.isFourKans()
	case play.SourceDiscard:
	}

	return r.LiveTiles() == 0 || r.isFourKans() || r.isFourthRiichiPending()
}

func (r *Round) isFourthRiichiPending() bool {
	if !r.undepositedRiichi.OK {
		return false
	}

	riichis := 1
	for _, deposited := range r.riichi {
		if deposited.OK {
			riichis++
		}
	}

	return riichis == tile.MaxSeats
}

func (r *Round) ReportFuriten() []play.Emitted {
	if r.endsOnceItsPromptPasses() {
		return nil
	}

	var events []play.Emitted
	for seat := range r.table().Seats() {
		furiten := r.shownFuriten(seat)
		if r.furiten[seat.Index()].Shown != furiten {
			r.furiten[seat.Index()].Shown = furiten
			events = append(events, toSeat(seat, play.FuritenChanged{Seat: seat, Furiten: furiten}))
		}
	}

	return events
}
