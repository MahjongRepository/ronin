package offer_test

import (
	"testing"

	"github.com/google/go-cmp/cmp"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine/internal/offer"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
)

func southSeatHolding(t *testing.T, held string, chi string) play.SeatRecord {
	t.Helper()
	south := seat(t, 1)
	seen := play.SeatRecord{
		Ruleset: play.RulesetRonin4P,
		Seat:    south,
		Hand:    copies(t, 0, held),
		Header:  play.RoundHeader{Dealer: seat(t, 0), Wind: tile.East},
		Phase:   play.PhasePlaying,
	}
	if chi != "" {
		seen.Players[south.Index()].Melds = []play.MeldView{calledMeld(t, play.MeldChi, 3, chi, seat(t, 0))}
	}

	return seen
}

func kindNames(t *testing.T, kinds tile.Kinds) string {
	t.Helper()
	var tiles []tile.Tile
	for kind := range kinds.All() {
		named, _ := tile.NewTile(kind)
		tiles = append(tiles, named)
	}

	return tile.TilesString(tiles)
}

func TestNoYakuWaits_ShouldNameTheWaitsAnOrdinaryRonScoresNoYakuOn(t *testing.T) {
	tests := []struct {
		name string
		held string
		chi  string
		want string
	}{
		{name: "silent closed shanpon", held: "123m456p789s2255s", want: "25s"},
		{name: "silent closed pinfu", held: "123m456p78999s23s", want: ""},
		{name: "open hand with a yaku on one side only", held: "456p567s88p23s", chi: "234m", want: "1s"},
		{name: "open shanpon with a yaku on the seat wind only", held: "456p789s22z55p", chi: "123m", want: "5p"},
		{name: "yaku by self-draw only", held: "555p777s33m66p", chi: "123m", want: "3m6p"},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			got := kindNames(t, offer.NoYakuWaits(southSeatHolding(t, tc.held, tc.chi)))
			if got != tc.want {
				t.Errorf("NoYakuWaits = %q, want %q", got, tc.want)
			}
		})
	}
}

func TestNoYaku_WhenTheSeatDeclaredRiichi_ShouldNameNothing(t *testing.T) {
	settled, drawn := southSeatHolding(t, "123m456p789s2255s", ""), southSeatHolding(t, "123m456p789s2255s7z", "")
	discards := []play.RiverTile{{Tile: copyOf(t, 0, "1z"), Riichi: true}}
	settled.Players[1].River, drawn.Players[1].River = discards, discards

	if got := offer.NoYakuWaits(settled); !got.IsEmpty() {
		t.Errorf("NoYakuWaits = %s, want none", kindNames(t, got))
	}
	if got := offer.NoYakuDiscards(drawn); len(got) != 0 {
		t.Errorf("NoYakuDiscards = %v, want none", got)
	}
}

func TestNoYakuDiscards_ShouldJudgeTheHandEachDiscardLeaves(t *testing.T) {
	seen := southSeatHolding(t, "456p567s88p23s1z", "234m")
	seen.Drawn = play.Some(copyOf(t, 0, "1z"))

	got := map[string]string{}
	for _, d := range offer.NoYakuDiscards(seen) {
		got[kindNames(t, tile.Kinds{}.With(d.Discard))] = kindNames(t, d.Waits)
	}

	if diff := cmp.Diff(map[string]string{"1z": "1s"}, got); diff != "" {
		t.Errorf("NoYakuDiscards differ (-want +got):\n%s", diff)
	}
	if settled := kindNames(t, offer.NoYakuWaits(seen)); settled != got["1z"] {
		t.Errorf("NoYakuWaits before the draw = %q, want the drawn tile's %q", settled, got["1z"])
	}
}
