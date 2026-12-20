package main

import (
	"fmt"
	"slices"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
	"github.com/MahjongRepository/ronin/backend/game/internal/wire"
)

func sanmaReplayFixtures() []replayFixture {
	return []replayFixture{
		{"nuki_tsumo.msgpack", nukiTsumo},
		{"nuki_robbed.msgpack", nukiRobbed},
		{"open_kan_nuki.msgpack", openKanNuki},
		{"exhaustive_draw.msgpack", sanmaExhaustiveDraw},
		{"game_end.msgpack", sanmaGameEnd},
	}
}

func playStagedSanma(s *staging, id string, rounds []stagedWall, start play.Option[play.StartPosition],
	want outcome, script func(g *stagedGame),
) (recording, error) {
	g := openStagedSanmaGame(id, rounds, start)
	script(g)
	played, err := g.replay(want)
	if s.err != nil {
		return recording{}, fmt.Errorf("%s: %w", id, s.err)
	}

	return played, err
}

func scoredYaku(yaku ...wire.Value) wire.Field {
	return field(wire.KeyHandResult, wire.Map{field(wire.KeyYaku, wire.Array(yaku))})
}

func yakuOf(id play.YakuID, han int) wire.Map {
	return hanOf(int(id), han)
}

func hanOf(wireID, han int) wire.Map {
	return wire.Map{field(wire.KeyYakuID, n(wireID)), field(wire.KeyHan, n(han))}
}

func nukiTsumo() (recording, error) {
	var s staging
	heldNorth, drawnNorth := s.id(0, "4z"), s.id(1, "4z")
	ura := s.id(3, "2p")
	wall := stagedWall{
		hands: [tile.MaxSeats][]tile.TileID{
			slices.Concat(s.ids(0, "234678p23467s5z"), []tile.TileID{heldNorth}),
			s.ids(1, "19m13579p2468s23z"),
			s.ids(2, "19m13579p2468s23z"),
		},
		draws: []stagedDraw{
			s.draw(0, s.id(0, "8s")), s.draw(1, s.id(0, "1z")), s.draw(2, s.id(0, "2z")), s.draw(0, drawnNorth),
		},
		rinshan: []tile.TileID{s.id(0, "3z"), s.id(1, "5z")},
		ura:     []tile.TileID{ura},
	}

	want := endsAt(result(wire.ResultTsumo, field(wire.KeyWinnerSeat, n(0)), field(wire.KeyUraDora, tileValues(ura)),
		scoredYaku(yakuOf(play.YakuTsumo, 1), yakuOf(play.YakuRiichi, 1), yakuOf(play.YakuRinshan, 1),
			hanOf(wire.YakuIDUraDora, 1), hanOf(wire.YakuIDNorthDora, 2))))
	return playStagedSanma(&s, "sanma-nuki-tsumo", []stagedWall{wall}, play.Option[play.StartPosition]{}, want,
		func(g *stagedGame) {
			g.nuki(0, heldNorth)
			g.riichi(0)
			g.tsumogiriUntil(0)
			g.nuki(0, drawnNorth)
			g.tsumo(0)
		})
}

func nukiRobbed() (recording, error) {
	var s staging
	robbedNorth := s.id(3, "4z")
	wall := stagedWall{
		hands: [tile.MaxSeats][]tile.TileID{
			s.ids(0, "234678p234678s4z"),
			slices.Concat(s.ids(1, "19m13579p2468s2z"), []tile.TileID{robbedNorth}),
			s.ids(2, "19m13579p2468s23z"),
		},
		draws: []stagedDraw{s.draw(0, s.id(0, "3z")), s.draw(1, s.id(0, "1z"))},
	}

	want := endsAt(append(
		ronResult(1, win(0, scoredYaku(yakuOf(play.YakuIppatsu, 1), yakuOf(play.YakuDaburuRiichi, 2)))),
		field(wire.KeyWinningTile, n(robbedNorth.Index()))))
	return playStagedSanma(&s, "sanma-nuki-robbed", []stagedWall{wall}, play.Option[play.StartPosition]{}, want,
		func(g *stagedGame) {
			g.riichi(0)
			g.nuki(1, robbedNorth)
			g.ron(0)
		})
}

func openKanNuki() (recording, error) {
	var s staging
	openKanTile, north := s.id(3, "5z"), s.id(0, "4z")
	wall := stagedWall{
		hands: [tile.MaxSeats][]tile.TileID{
			s.ids(1, "19m13579p2468s23z"),
			slices.Concat(s.ids(0, "234678p299s555z"), []tile.TileID{north}),
			s.ids(2, "19m13579p2468s23z"),
		},
		draws:   []stagedDraw{s.draw(0, openKanTile)},
		rinshan: []tile.TileID{s.id(0, "3s"), s.id(0, "4s")},
	}

	want := endsAt(result(wire.ResultTsumo, field(wire.KeyWinnerSeat, n(1)),
		scoredYaku(yakuOf(play.YakuRinshan, 1), yakuOf(play.YakuHaku, 1), hanOf(wire.YakuIDNorthDora, 1))))
	return playStagedSanma(&s, "sanma-open-kan-nuki", []stagedWall{wall}, play.Option[play.StartPosition]{}, want,
		func(g *stagedGame) {
			g.tsumogiri(0)
			g.kan(1, openKanTile, play.KanOpen)
			g.nuki(1, north)
			g.tsumo(1)
		})
}

func sanmaExhaustiveDraw() (recording, error) {
	var s staging
	const tenpaiSeat = 1
	exhausted := stagedWall{
		hands: [tile.MaxSeats][]tile.TileID{
			s.ids(0, "19m258p2468s1777z"),
			slices.Concat(s.ids(1, "123456789p111s"), s.ids(3, "7z")),
			s.ids(2, "19m258p2468s1236z"),
		},
	}
	next := stagedWall{
		hands: [tile.MaxSeats][]tile.TileID{
			s.ids(0, "19m13579p2468s23z"), s.ids(1, "19m13579p2468s23z"), s.ids(2, "19m13579p2468s23z"),
		},
		dealer: s.seat(tenpaiSeat),
	}

	want := thenRecord(
		result(wire.ResultExhaustiveDraw,
			field(wire.KeyTenpaiSeats, ints(tenpaiSeat)), field(wire.KeyNotenSeats, ints(0, 2))),
		wire.EventRoundStarted, wire.Map{
			field(wire.KeyDealer, n(tenpaiSeat)), field(wire.KeyHonba, n(1)), field(wire.KeyRiichiSticks, n(1)),
		})
	return playStagedSanma(&s, "sanma-exhaustive-draw", []stagedWall{exhausted, next}, play.Option[play.StartPosition]{},
		want, func(g *stagedGame) {
			g.tsumogiri(0)
			g.riichi(tenpaiSeat)
			g.tsumogiriToRoundEnd()
			g.confirmRound()
		})
}

func sanmaGameEnd() (recording, error) {
	var s staging
	south3 := play.StartPosition{
		Scores: [tile.MaxSeats]int{42000, 33000, 30000}, Dealer: s.seat(2), Wind: tile.South, RoundNumber: 5,
	}
	wall := stagedWall{
		hands: [tile.MaxSeats][]tile.TileID{
			s.ids(0, "234678p234678s5z"),
			s.ids(1, "19m13579p2468s23z"),
			s.ids(2, "19m13579p2468s23z"),
		},
		draws:  []stagedDraw{s.draw(2, s.id(0, "1z")), s.draw(0, s.id(0, "3z")), s.draw(1, s.id(1, "5z"))},
		dealer: south3.Dealer,
	}

	want := thenRecord(ronResult(1, win(0)), wire.EventGameEnd, wire.Map{field(wire.KeyWinnerSeat, n(0))})
	return playStagedSanma(&s, "sanma-game-end", []stagedWall{wall}, play.Some(south3), want, func(g *stagedGame) {
		g.tsumogiri(2)
		g.riichi(0)
		g.tsumogiri(1)
		g.ron(0)
	})
}
