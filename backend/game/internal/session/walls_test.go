package session_test

import (
	"slices"
	"testing"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
)

const (
	handSize      = 13
	dealBlocks    = 3
	dealBlockSize = 4
)

func copies(t *testing.T, first int, mpsz string) []tile.TileID {
	t.Helper()
	parsed, err := tile.ParseTiles(mpsz)
	if err != nil {
		t.Fatalf("ParseTiles(%q) error = %v", mpsz, err)
	}

	var seen [tile.KindCount]int
	got := make([]tile.TileID, 0, len(parsed))
	for _, p := range parsed {
		kind := p.Kind()
		id, ok := tile.NewTileID(int(kind)*tile.CopiesPerKind + first + seen[kind])
		if !ok {
			t.Fatalf("no copy %d of %v", first+seen[kind], kind)
		}

		got = append(got, id)
		seen[kind]++
	}

	return got
}

func dealSlot(offset, i int, table tile.Table) int {
	dealRoundSize := table.SeatCount() * dealBlockSize
	if block := i / dealBlockSize; block < dealBlocks {
		return block*dealRoundSize + offset*dealBlockSize + i%dealBlockSize
	}

	return dealBlocks*dealRoundSize + offset
}

func fixedWall(t *testing.T, hands [tile.MaxSeats][]tile.TileID, draws []tile.TileID) [tile.TileIDCount]tile.TileID {
	t.Helper()
	slots := tile.AllTileIDs()
	layOutWall(t, slots[:], tile.FourPlayer, hands, draws)
	return slots
}

func sanmaWall(t *testing.T, hands [tile.MaxSeats][]tile.TileID, draws []tile.TileID) [tile.SanmaTileIDCount]tile.TileID {
	t.Helper()
	slots := tile.SanmaTileIDs()
	layOutWall(t, slots[:], tile.ThreePlayer, hands, draws)
	return slots
}

func layOutWall(
	t *testing.T, slots []tile.TileID, table tile.Table, hands [tile.MaxSeats][]tile.TileID, draws []tile.TileID,
) {
	t.Helper()
	inPlay := slices.Clone(slots)
	filled := make([]bool, len(slots))
	var placed []tile.TileID
	place := func(slot int, at tile.TileID) {
		if slices.Contains(placed, at) {
			t.Fatalf("wall places tile %d twice", at.Index())
		}

		slots[slot], filled[slot] = at, true
		placed = append(placed, at)
	}

	for s := range table.Seats() {
		for i, held := range hands[s.Index()] {
			place(dealSlot(s.Index(), i, table), held)
		}
	}

	for i, drawn := range draws {
		place(table.SeatCount()*handSize+i, drawn)
	}

	var free []tile.TileID
	for _, unplaced := range inPlay {
		if !slices.Contains(placed, unplaced) {
			free = append(free, unplaced)
		}
	}

	for slot := range slots {
		if !filled[slot] {
			slots[slot], free = free[0], free[1:]
		}
	}
}

func shuffledWall(seed engine.Seed, round uint32) [tile.TileIDCount]tile.TileID {
	tiles, _ := engine.RoundWall(seed, round)
	return tiles
}

func junkHand(t *testing.T, first int) []tile.TileID {
	t.Helper()
	return copies(t, first, "1357m2468p1379s7z")
}

func doubleRonWall(t *testing.T) [tile.TileIDCount]tile.TileID {
	t.Helper()
	return fixedWall(t, [tile.MaxSeats][]tile.TileID{
		junkHand(t, 2),
		copies(t, 0, "123456789m123p5s"),
		copies(t, 1, "123456789p111z5s"),
		junkHand(t, 3),
	}, copies(t, 3, "5s"))
}

func chiAndPonWall(t *testing.T) [tile.TileIDCount]tile.TileID {
	t.Helper()
	return fixedWall(t, [tile.MaxSeats][]tile.TileID{
		junkHand(t, 2),
		copies(t, 1, "1357m2468p1346s7z"),
		slices.Concat(copies(t, 3, "1357m2468p79s6z"), copies(t, 1, "55s")),
		junkHand(t, 0),
	}, copies(t, 3, "5s"))
}

func ronAndPonWall(t *testing.T) [tile.TileIDCount]tile.TileID {
	t.Helper()
	return fixedWall(t, [tile.MaxSeats][]tile.TileID{
		junkHand(t, 2),
		copies(t, 0, "123456789m123p5s"),
		copies(t, 1, "1357m2468p55s79s6z"),
		junkHand(t, 3),
	}, copies(t, 3, "5s"))
}

func chiThenRonWall(t *testing.T) [tile.TileIDCount]tile.TileID {
	t.Helper()
	return fixedWall(t, [tile.MaxSeats][]tile.TileID{
		junkHand(t, 2),
		copies(t, 1, "1357m2468p1346s7z"),
		copies(t, 0, "123456789m123p5s"),
		junkHand(t, 3),
	}, copies(t, 3, "5s"))
}
