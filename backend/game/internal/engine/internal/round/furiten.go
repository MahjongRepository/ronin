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

func (r *Round) isMidTurnBehindARonPrompt(seat tile.Seat) bool {
	return r.prompt.OK && r.prompt.Value.source != play.SourceDiscard && r.prompt.Value.from == seat
}

func (r *Round) shownFuriten(seat tile.Seat) bool {
	furiten := r.furiten[seat.Index()]
	if r.hands[seat.Index()].count%3 == drawnHandRemainder {
		return furiten.Shown || furiten.BlocksRon()
	}

	river := r.rivers[seat.Index()]
	return furiten.BlocksRon() || (len(river) > 0 && offer.IsDiscardFuriten(r.waits(seat), river))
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
		if r.isMidTurnBehindARonPrompt(seat) {
			continue
		}

		furiten := r.shownFuriten(seat)
		if r.furiten[seat.Index()].Shown != furiten {
			r.furiten[seat.Index()].Shown = furiten
			events = append(events, toSeat(seat, play.FuritenChanged{Seat: seat, Furiten: furiten}))
		}
	}

	return events
}
