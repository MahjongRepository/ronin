package tenhou

import (
	"testing"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
	"github.com/MahjongRepository/ronin/backend/game/internal/wire"
)

type capturedMeld struct {
	code   int
	from   int
	called int
	held   [2]int
}

var capturedTenhouMelds = []capturedMeld{
	{code: 46207, from: 3, called: 79, held: [2]int{83, 84}},
	{code: 56519, from: 3, called: 94, held: [2]int{88, 97}},
	{code: 30807, from: 3, called: 50, held: [2]int{54, 56}},
	{code: 25131, from: 3, called: 66, held: [2]int{67, 64}},
	{code: 33079, from: 3, called: 58, held: [2]int{50, 53}},
	{code: 12623, from: 3, called: 17, held: [2]int{22, 26}},
	{code: 34378, from: 2, called: 89, held: [2]int{91, 88}},
	{code: 18986, from: 2, called: 50, held: [2]int{51, 48}},
	{code: 55391, from: 3, called: 91, held: [2]int{94, 96}},
	{code: 12299, from: 3, called: 33, held: [2]int{35, 34}},
	{code: 22121, from: 1, called: 57, held: [2]int{58, 56}},
	{code: 31275, from: 3, called: 82, held: [2]int{83, 80}},
	{code: 13385, from: 1, called: 35, held: [2]int{33, 32}},
	{code: 20671, from: 3, called: 33, held: [2]int{27, 29}},
	{code: 30903, from: 3, called: 50, held: [2]int{53, 57}},
	{code: 35847, from: 3, called: 60, held: [2]int{52, 56}},
	{code: 32778, from: 2, called: 86, held: [2]int{85, 87}},
	{code: 55807, from: 3, called: 91, held: [2]int{95, 99}},
	{code: 47167, from: 3, called: 81, held: [2]int{79, 84}},
	{code: 12297, from: 1, called: 33, held: [2]int{35, 34}},
	{code: 5131, from: 3, called: 14, held: [2]int{13, 15}},
	{code: 15369, from: 1, called: 41, held: [2]int{42, 43}},
	{code: 2057, from: 1, called: 6, held: [2]int{7, 5}},
	{code: 38411, from: 3, called: 101, held: [2]int{103, 102}},
}

func tileIDs(t *testing.T, ns ...int) []tile.TileID {
	t.Helper()
	ids := make([]tile.TileID, 0, len(ns))
	for _, n := range ns {
		id, ok := tile.NewTileID(n)
		if !ok {
			t.Fatalf("NewTileID(%d) refused", n)
		}

		ids = append(ids, id)
	}

	return ids
}

func TestMeldCode_WhenGivenTheMeldsOfACapturedTenhouPlay_ShouldWriteTheirTenhouIntegers(t *testing.T) {
	for _, captured := range capturedTenhouMelds {
		kind := play.MeldChi
		if captured.held[0]/tile.CopiesPerKind == captured.held[1]/tile.CopiesPerKind {
			kind = play.MeldPon
		}

		tiles := tileIDs(t, captured.called, captured.held[0], captured.held[1])
		meld := wire.Meld{
			Caller: seat(t, 0), Kind: kind, Tiles: tiles, Called: play.Some(tiles[0]),
			From: play.Some(seat(t, captured.from)),
		}

		got, err := meldCode(meld)
		if err != nil || got != captured.code {
			t.Errorf("meldCode(%+v) = %d, %v; want %d", captured, got, err, captured.code)
		}
	}
}

func TestMeldCode_WhenTheMeldIsAKan_ShouldWriteItsTileAndOnlyAnOpenKansSource(t *testing.T) {
	quad := tileIDs(t, 104, 105, 106, 107)
	closed := wire.Meld{Caller: seat(t, 2), Kind: play.MeldClosedKan, Tiles: quad}
	open := wire.Meld{
		Caller: seat(t, 2), Kind: play.MeldOpenKan, Tiles: quad, Called: play.Some(quad[2]), From: play.Some(seat(t, 3)),
	}

	if got, err := meldCode(closed); err != nil || got != 26624 {
		t.Errorf("closed kan code = %d, %v; want 26624", got, err)
	}

	if got, err := meldCode(open); err != nil || got != 27137 {
		t.Errorf("open kan code = %d, %v; want 27137", got, err)
	}
}

func TestCallString_WhenGivenACallOfEachKindAndSource_ShouldWriteTenhouLetterAndTileOrder(t *testing.T) {
	const caller, shimocha, toimen, kamicha = 0, 1, 2, 3
	called := func(kind play.MeldKind, from int, calledID int, ids ...int) wire.Meld {
		calledTile, _ := tile.NewTileID(calledID)
		return wire.Meld{
			Caller: seat(t, caller), Kind: kind, Tiles: tileIDs(t, ids...), Called: play.Some(calledTile),
			From: play.Some(seat(t, from)),
		}
	}
	addedKan := called(play.MeldAddedKan, shimocha, 89, 88, 89, 90, 91)
	addedKan.Added = play.Some(tileIDs(t, 88)[0])
	closedKan := wire.Meld{Caller: seat(t, caller), Kind: play.MeldClosedKan, Tiles: tileIDs(t, 88, 89, 90, 91)}

	tests := []struct {
		name string
		meld wire.Meld
		aka  tile.AkaDora
		want string
	}{
		{name: "chi of the red 5p", meld: called(play.MeldChi, kamicha, 52, 52, 56, 60), aka: tile.AkaDoraEnabled, want: "c522627"},
		{name: "pon from kamicha", meld: called(play.MeldPon, kamicha, 17, 16, 17, 18), aka: tile.AkaDoraEnabled, want: "p151551"},
		{name: "pon from toimen", meld: called(play.MeldPon, toimen, 17, 16, 17, 18), aka: tile.AkaDoraEnabled, want: "15p1551"},
		{name: "pon from shimocha", meld: called(play.MeldPon, shimocha, 17, 16, 17, 18), aka: tile.AkaDoraEnabled, want: "1551p15"},
		{name: "pon of the red 5m", meld: called(play.MeldPon, toimen, 16, 16, 17, 18), aka: tile.AkaDoraEnabled, want: "15p5115"},
		{name: "pon without aka", meld: called(play.MeldPon, toimen, 17, 16, 17, 18), aka: tile.AkaDoraDisabled, want: "15p1515"},
		{
			name: "open kan from kamicha", meld: called(play.MeldOpenKan, kamicha, 135, 132, 133, 134, 135),
			aka: tile.AkaDoraEnabled, want: "m47474747",
		},
		{
			name: "open kan from toimen", meld: called(play.MeldOpenKan, toimen, 135, 132, 133, 134, 135),
			aka: tile.AkaDoraEnabled, want: "47m474747",
		},
		{
			name: "open kan from shimocha", meld: called(play.MeldOpenKan, shimocha, 135, 132, 133, 134, 135),
			aka: tile.AkaDoraEnabled, want: "474747m47",
		},
		{name: "added kan of the red 5s", meld: addedKan, aka: tile.AkaDoraEnabled, want: "3535k5335"},
		{name: "closed kan of 5s with aka", meld: closedKan, aka: tile.AkaDoraEnabled, want: "353535a53"},
		{name: "closed kan of 5s without aka", meld: closedKan, aka: tile.AkaDoraDisabled, want: "353535a35"},
	}

	for _, tc := range tests {
		if got, err := callString(tc.meld, tc.aka); err != nil || got != tc.want {
			t.Errorf("%s: callString = %q, %v; want %q", tc.name, got, err, tc.want)
		}
	}
}
