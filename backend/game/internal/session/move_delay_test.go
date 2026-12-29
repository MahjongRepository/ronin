package session

import (
	"slices"
	"testing"
	"time"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
)

func TestRandomMoveDelay_ShouldVaryInItsRangeAndShortenWithTheTurn(t *testing.T) {
	for _, tc := range []struct {
		name            string
		pace            MovePace
		baseTurn        time.Duration
		shortest, until time.Duration
	}{
		{"a call", PaceCall, 5 * time.Second, 722 * time.Millisecond, 2529 * time.Millisecond},
		{"a call on a 3 s turn", PaceCall, 3 * time.Second, 565 * time.Millisecond, 1979 * time.Millisecond},
		{"a call on turbo", PaceCall, turboBaseTurn, 582 * time.Millisecond, 1540 * time.Millisecond},
		{"the hardest discard on turbo", PaceHardDiscard, turboBaseTurn, 459 * time.Millisecond, 1530 * time.Millisecond},
	} {
		t.Run(tc.name, func(t *testing.T) {
			delays := make([]time.Duration, 0, 500)
			for range cap(delays) {
				delays = append(delays, RandomMoveDelay(tc.pace, tc.baseTurn))
			}

			shortest, longest := slices.Min(delays), slices.Max(delays)
			if shortest < tc.shortest || longest > tc.until || shortest == longest {
				t.Errorf("delays run from %v to %v, want them spread within %v to %v", shortest, longest, tc.shortest, tc.until)
			}
		})
	}

	for _, baseTurn := range []time.Duration{turboBaseTurn, shortTurn, 5 * time.Second} {
		if got := RandomMoveDelay(PacePass, baseTurn); got != 0 {
			t.Errorf("a pass on a %v turn takes %v, want none", baseTurn, got)
		}
	}
}

func TestRandomMoveDelay_ShouldLetTheLastDiscardLandOnEveryTimer(t *testing.T) {
	const clientDiscardLanding = 200 * time.Millisecond

	for pace := PaceCall; pace <= PaceFirstDiscard; pace++ {
		for _, baseTurn := range []time.Duration{turboBaseTurn, shortTurn, 5 * time.Second} {
			for range 500 {
				if got := RandomMoveDelay(pace, baseTurn); got <= clientDiscardLanding {
					t.Errorf("pace %d on a %v turn takes %v, want over %v", pace, baseTurn, got, clientDiscardLanding)
					break
				}
			}
		}
	}
}

func TestMovePaceOf_ShouldTakeTheFirstPaceThatFitsTheMove(t *testing.T) {
	ids := tile.AllTileIDs()
	drawn, held := ids[0], ids[40]
	pair := [2]tile.TileID{ids[41], ids[42]}
	seats := slices.Collect(tile.FourPlayer.Seats())
	self, other := seats[1], seats[2]
	plain := []play.Action{play.DiscardAction(held), play.DiscardAction(drawn)}
	with := func(extra play.Action) []play.Action { return append(slices.Clone(plain), extra) }
	draw := play.TurnAfterDraw{Drawn: drawn}
	riichi := []play.RiverTile{{Tile: ids[50], Riichi: true}}

	for _, tc := range []struct {
		name       string
		context    play.DecisionContext
		legal      []play.Action
		action     play.Action
		ownRiver   []play.RiverTile
		otherRiver []play.RiverTile
		dealer     bool
		want       MovePace
	}{
		{name: "drawn tile", context: draw, legal: plain, action: play.DiscardAction(drawn), want: PaceTsumogiri},
		{name: "drawn tile facing a riichi", context: draw, legal: plain, action: play.DiscardAction(drawn), otherRiver: riichi, want: PaceTsumogiri},
		{name: "drawn tile over a tsumo", context: draw, legal: with(play.TsumoAction()), action: play.DiscardAction(drawn), want: PaceDiscard},
		{name: "drawn tile over a riichi", context: draw, legal: with(play.RiichiAction(held)), action: play.DiscardAction(drawn), want: PaceHardDiscard},
		{name: "hand tile", context: draw, legal: plain, action: play.DiscardAction(held), want: PaceDiscard},
		{name: "hand tile facing a riichi", context: draw, legal: plain, action: play.DiscardAction(held), otherRiver: riichi, want: PaceHardDiscard},
		{name: "riichi", context: draw, legal: with(play.RiichiAction(held)), action: play.RiichiAction(held), want: PaceHardDiscard},
		{name: "drawn tile in riichi", context: draw, legal: plain[1:], action: play.DiscardAction(drawn), ownRiver: riichi, otherRiver: riichi, want: PaceRiichiTsumogiri},
		{
			name: "drawn tile in riichi over a kan", context: draw, action: play.DiscardAction(drawn), ownRiver: riichi,
			legal: []play.Action{plain[1], play.KanAction(play.KanClosed, drawn)}, want: PaceDiscard,
		},
		{name: "dealer's first drawn tile", context: draw, legal: plain, action: play.DiscardAction(drawn), dealer: true, want: PaceFirstDiscard},
		{name: "discard after a call", context: play.TurnAfterCall{}, legal: plain, action: play.DiscardAction(held), otherRiver: riichi, want: PaceCallDiscard},
		{
			name: "discard after a kan", context: play.TurnAfterDraw{Drawn: drawn, Rinshan: true}, legal: plain,
			action: play.DiscardAction(drawn), want: PaceCallDiscard,
		},
		{name: "closed kan", context: draw, legal: with(play.KanAction(play.KanClosed, held)), action: play.KanAction(play.KanClosed, held), want: PaceDiscard},
		{name: "open kan", context: play.Call{}, action: play.KanAction(play.KanOpen, held), want: PaceCall},
		{name: "pon", context: play.Call{}, action: play.PonAction(pair), otherRiver: riichi, want: PaceCall},
		{name: "ron", context: play.Call{}, action: play.RonAction(), want: PaceRon},
		{name: "tsumo", context: draw, legal: with(play.TsumoAction()), action: play.TsumoAction(), dealer: true, want: PaceTsumo},
		{name: "pass on a ron", context: play.Call{}, legal: []play.Action{play.RonAction(), play.PassAction()}, action: play.PassAction(), want: PacePass},
	} {
		t.Run(tc.name, func(t *testing.T) {
			record := play.SeatRecord{Seat: self}
			record.Header.Dealer = other
			if tc.dealer {
				record.Header.Dealer = self
			}

			record.Players[self.Index()].River = tc.ownRiver
			record.Players[other.Index()].River = tc.otherRiver
			decision := play.Decision{Seat: self, Context: tc.context, Legal: tc.legal}
			if got := movePaceOf(record, decision, tc.action); got != tc.want {
				t.Errorf("pace = %d, want %d", got, tc.want)
			}
		})
	}
}
