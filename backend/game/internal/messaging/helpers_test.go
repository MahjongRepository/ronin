package messaging_test

import (
	"slices"
	"strconv"
	"testing"

	"github.com/google/go-cmp/cmp"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
	"github.com/MahjongRepository/ronin/backend/game/internal/messaging"
	"github.com/MahjongRepository/ronin/backend/game/internal/wire"
)

func id(t *testing.T, n int) tile.TileID {
	t.Helper()
	got, ok := tile.NewTileID(n)
	if !ok {
		t.Fatalf("NewTileID(%d) refused", n)
	}

	return got
}

func ids(t *testing.T, ns ...int) []tile.TileID {
	t.Helper()
	got := make([]tile.TileID, 0, len(ns))
	for _, n := range ns {
		got = append(got, id(t, n))
	}

	return got
}

func seat(t *testing.T, n int) tile.Seat {
	t.Helper()
	got, ok := tile.NewSeat(n)
	if !ok {
		t.Fatalf("NewSeat(%d) refused", n)
	}

	return got
}

func withWaitID(m wire.Map, v wire.Value) wire.Map {
	replaced := slices.Clone(m)
	for i := range replaced {
		if replaced[i].Key == wire.KeyWaitID {
			replaced[i].Value = v
		}
	}

	return replaced
}

func field(t *testing.T, m wire.Map, k wire.Key) wire.Value {
	t.Helper()
	v, ok := m.Get(k)
	if !ok {
		t.Fatalf("%v has no %v", m, k)
	}

	return v
}

func keys(m wire.Map) []wire.Key {
	got := make([]wire.Key, 0, len(m))
	for _, f := range m {
		got = append(got, f.Key)
	}

	return got
}

func assertMap(t *testing.T, what string, got, want wire.Map) {
	t.Helper()
	if diff := cmp.Diff(want, got); diff != "" {
		t.Errorf("%s differs (-want +got):\n%s", what, diff)
	}
}

func scores(points ...int) wire.StrMap {
	m := make(wire.StrMap, 0, len(points))
	for i, p := range points {
		m = append(m, wire.StrField{Key: strconv.Itoa(i), Value: wire.Int(p)})
	}

	return m
}

func intArray(ns ...int) wire.Array {
	a := make(wire.Array, 0, len(ns))
	for _, n := range ns {
		a = append(a, wire.Int(n))
	}

	return a
}

func testRoster() messaging.Roster {
	return messaging.Roster{GameID: "game1", Names: [tile.SeatCount]string{"Alice", "Bob", "Charlie", "Dave"}}
}

func timerSettings() messaging.TimerSettings {
	return messaging.TimerSettings{BaseTurn: 5, Bank: 20, MaxBank: 20, RoundAdvanceTimeout: 10, GameStartConfirm: 3}
}
