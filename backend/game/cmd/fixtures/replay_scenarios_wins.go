package main

import (
	"slices"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
	"github.com/MahjongRepository/ronin/backend/game/internal/wire"
)

func riichiFixture() (recording, error) {
	var s staging
	ponnedRiichiTile := s.id(2, "7z")
	secondRiichiTile := s.id(0, "4z")
	ura := s.id(1, "8p")
	wall := stagedWall{
		hands: [tile.SeatCount][]tile.TileID{
			slices.Concat(s.ids(3, "18m268p168s1234z"), s.ids(0, "5m")),
			slices.Concat(s.ids(0, "123m456789p349s"), s.ids(1, "9s")),
			slices.Concat(s.ids(2, "147m1p147s2356z"), s.ids(0, "7z"), s.ids(1, "7z")),
			slices.Concat(s.ids(1, "234m234p"), s.ids(0, "678m678s"), []tile.TileID{secondRiichiTile}),
		},
		draws: []stagedDraw{
			s.draw(0, s.id(3, "3m")), s.draw(1, s.id(1, "9m")), s.draw(2, s.id(0, "3z")), s.draw(3, s.id(1, "1s")),
			s.draw(0, s.id(2, "2m")), s.draw(1, ponnedRiichiTile), s.draw(3, s.id(1, "9p")), s.draw(0, s.id(0, "6z")),
			s.draw(1, s.id(0, "1p")), s.draw(2, s.id(0, "4m")), s.draw(3, s.id(1, "6z")), s.draw(0, s.id(0, "2z")),
			s.draw(1, s.id(1, "5s")),
		},
		ura: []tile.TileID{ura},
	}

	want := endsAt(result(wire.ResultTsumo, field(wire.KeyWinnerSeat, n(1)), field(wire.KeyUraDora, tileValues(ura))))
	return playStaged(&s, staged("riichi", wall), want, func(g *stagedGame) {
		g.discard(0, s.id(3, "1z"))
		g.tsumogiri(1)
		g.tsumogiri(2)
		g.tsumogiri(3)

		g.discard(0, s.id(3, "8m"))
		g.riichi(1)
		g.pon(2)
		g.discard(2, s.id(2, "2z"))

		g.riichiOn(3, secondRiichiTile)
		g.tsumogiriUntil(1)
		g.tsumogiri(1)
		g.tsumogiriUntil(1)
		g.tsumo(1)
	})
}

func kansFixture() (recording, error) {
	var s staging
	openKanTile := s.id(3, "6z")
	ponnedTile := s.id(2, "5z")
	addedKanTile := s.id(3, "5z")
	closedKanTile := s.id(3, "1s")
	wall := stagedWall{
		hands: [tile.SeatCount][]tile.TileID{
			slices.Concat([]tile.TileID{openKanTile}, s.ids(1, "147m147p258s123z")),
			slices.Concat(s.ids(0, "55z"), s.ids(1, "258m258p369s47z")),
			slices.Concat(s.ids(0, "66z"), s.ids(2, "36m369p479s126z")),
			slices.Concat(s.ids(0, "111s"), s.ids(0, "234m567p678s"), []tile.TileID{ponnedTile}),
		},
		draws: []stagedDraw{
			s.draw(0, s.id(2, "4z")), s.draw(3, s.id(0, "9m")), s.draw(2, s.id(3, "2z")), s.draw(3, s.id(3, "3z")),
			s.draw(0, s.id(3, "4z")), s.draw(1, addedKanTile), s.draw(2, s.id(2, "7z")), s.draw(3, closedKanTile),
		},
		rinshan: []tile.TileID{s.id(3, "7z"), s.id(3, "3m"), s.id(1, "9m")},
	}

	want := endsAt(result(wire.ResultTsumo, field(wire.KeyWinnerSeat, n(3))))
	return playStaged(&s, staged("kans", wall), want, func(g *stagedGame) {
		g.discard(0, openKanTile)
		g.kan(2, openKanTile, play.KanOpen)
		g.tsumogiri(2)

		g.discard(3, ponnedTile)
		g.pon(1)
		g.discard(1, s.id(1, "4z"))
		g.tsumogiriUntil(1)

		g.kan(1, addedKanTile, play.KanAdded)
		g.tsumogiri(1)
		g.tsumogiriUntil(3)

		g.kan(3, closedKanTile, play.KanClosed)
		g.tsumo(3)
	})
}

func ronRiichiDiscard() (recording, error) {
	var s staging
	riichiDiscard := s.id(1, "4p")
	wall := stagedWall{
		hands: [tile.SeatCount][]tile.TileID{
			s.ids(2, "1m1569p1589s1234z"),
			s.ids(0, "123456789m23p11s"),
			slices.Concat(s.ids(0, "789p234567s"), s.ids(1, "5567m")),
			s.ids(3, "1m1569p1589s1234z"),
		},
		draws: []stagedDraw{s.draw(0, s.id(0, "5z")), s.draw(1, s.id(0, "6z")), s.draw(2, riichiDiscard)},
	}

	want := endsAt(ronResult(2, win(1, field(wire.KeyRiichiCollected, n(1)))))
	return playStaged(&s, staged("ron-riichi-discard", wall), want, func(g *stagedGame) {
		g.tsumogiri(0)
		g.riichi(1)
		g.riichi(2)
		g.ron(1)
	})
}

func doubleRonFixture() (recording, error) {
	var s staging
	wall := stagedWall{
		hands: [tile.SeatCount][]tile.TileID{
			s.ids(2, "178m129p159s1234z"),
			s.ids(0, "123456789m23p11s"),
			s.ids(1, "23499m56p456678s"),
			s.ids(3, "178m129p159s1234z"),
		},
		draws: []stagedDraw{
			s.draw(0, s.id(0, "5z")), s.draw(1, s.id(0, "6z")), s.draw(2, s.id(0, "7z")), s.draw(3, s.id(1, "5z")),
			s.draw(0, s.id(2, "4p")),
		},
	}

	want := endsAt(ronResult(0,
		win(1, field(wire.KeyRiichiCollected, n(2))), win(2, field(wire.KeyRiichiCollected, n(0)))))
	return playStaged(&s, staged("double-ron", wall), want, func(g *stagedGame) {
		g.tsumogiri(0)
		g.riichi(1)
		g.riichi(2)
		g.tsumogiri(3)
		g.tsumogiri(0)
		g.ron(1, 2)
	})
}

func chankanWall(s *staging, seat3 []tile.TileID, seat3Draw tile.TileID) stagedWall {
	return stagedWall{
		hands: [tile.SeatCount][]tile.TileID{
			slices.Concat(s.ids(2, "258m17p369s1234z"), s.ids(2, "6p")),
			slices.Concat(s.ids(0, "66p"), s.ids(1, "147m19p258s123z")),
			s.ids(0, "123456789m45p19s"),
			seat3,
		},
		draws: []stagedDraw{
			s.draw(0, s.id(0, "7z")), s.draw(2, s.id(1, "1s")), s.draw(3, seat3Draw), s.draw(0, s.id(2, "7z")),
			s.draw(1, s.id(3, "6p")),
		},
	}
}

func robbedBy(winner, declarer int, robbed tile.TileID) wire.Map {
	return append(ronResult(declarer, win(winner)), field(wire.KeyWinningTile, n(robbed.Index())))
}

func chankanAdded() (recording, error) {
	var s staging
	ponnedTile, addedKanTile := s.id(2, "6p"), s.id(3, "6p")
	wall := chankanWall(&s, s.ids(3, "258m17p369s12345z"), s.id(1, "7z"))

	want := endsAt(robbedBy(2, 1, addedKanTile))
	return playStaged(&s, staged("chankan-added", wall), want, func(g *stagedGame) {
		g.discard(0, ponnedTile)
		g.pon(1)
		g.discard(1, s.id(1, "1z"))
		g.discard(2, s.id(0, "9s"))
		g.tsumogiri(3)
		g.tsumogiri(0)

		g.kan(1, addedKanTile, play.KanAdded)
		g.ron(2)
	})
}

func chankanAIReplacement() (recording, error) {
	var s staging
	ponnedTile, addedKanTile := s.id(2, "6p"), s.id(3, "6p")
	wall := chankanWall(&s, slices.Concat(s.ids(3, "234567m4p456s1z"), s.ids(0, "55z")), s.id(3, "5p"))

	want := endsAt(robbedBy(2, 1, addedKanTile))
	return playStaged(&s, staged("chankan-ai-replacement", wall), want, func(g *stagedGame) {
		g.discard(0, ponnedTile)
		g.pon(1)
		g.discard(1, s.id(1, "1z"))
		g.discard(2, s.id(0, "9s"))
		g.discard(3, s.id(3, "1z"))
		g.tsumogiri(0)

		g.kan(1, addedKanTile, play.KanAdded)
		g.leave(3)
		g.ron(2)
	})
}

func chankanClosedKokushi() (recording, error) {
	var s staging
	closedKanTile := s.id(3, "9m")
	wall := stagedWall{
		hands: [tile.SeatCount][]tile.TileID{
			s.ids(2, "357m357p35789s12z"),
			slices.Concat(s.ids(0, "999m"), s.ids(1, "246m2468p246s")),
			s.ids(0, "11m19p19s1234567z"),
			s.ids(3, "357m357p35789s12z"),
		},
		draws: []stagedDraw{
			s.draw(0, s.id(1, "3z")), s.draw(1, s.id(1, "4z")), s.draw(2, s.id(1, "5z")), s.draw(3, s.id(1, "6z")),
			s.draw(0, s.id(1, "7z")), s.draw(1, closedKanTile),
		},
	}

	want := endsInGame(robbedBy(2, 1, closedKanTile))
	return playStaged(&s, staged("chankan-closed-kokushi", wall), want, func(g *stagedGame) {
		g.tsumogiriUntil(1)
		g.tsumogiri(1)
		g.tsumogiriUntil(1)
		g.kan(1, closedKanTile, play.KanClosed)
		g.ron(2)
	})
}

func paoFixture() (recording, error) {
	var s staging
	firstDragon, secondDragon, liableDragon := s.id(2, "5z"), s.id(2, "6z"), s.id(2, "7z")
	wall := stagedWall{
		hands: [tile.SeatCount][]tile.TileID{
			slices.Concat(s.ids(2, "258m258p258s12z"), []tile.TileID{firstDragon, liableDragon}),
			s.ids(0, "1234m9p19s556677z"),
			slices.Concat(s.ids(1, "258m258p258s123z"), []tile.TileID{secondDragon}),
			slices.Concat(s.ids(3, "258m258p258s123z"), s.ids(3, "9s")),
		},
		draws: []stagedDraw{
			s.draw(0, s.id(1, "1p")), s.draw(2, s.id(2, "1p")), s.draw(2, s.id(3, "1p")), s.draw(3, s.id(1, "9m")),
			s.draw(0, s.id(2, "9m")), s.draw(2, s.id(3, "9m")), s.draw(3, s.id(0, "3p")), s.draw(0, s.id(1, "3p")),
			s.draw(1, s.id(1, "4m")),
		},
	}

	want := endsInGame(result(wire.ResultTsumo, field(wire.KeyWinnerSeat, n(1)), field(wire.KeyPaoSeat, n(0))))
	return playStaged(&s, staged("pao", wall), want, func(g *stagedGame) {
		g.discard(0, firstDragon)
		g.pon(1)
		g.discard(1, s.id(0, "9p"))

		g.discard(2, secondDragon)
		g.pon(1)
		g.discard(1, s.id(0, "1s"))

		g.tsumogiriUntil(0)
		g.discard(0, liableDragon)
		g.pon(1)
		g.discard(1, s.id(0, "9s"))

		g.tsumogiriUntil(1)
		g.tsumo(1)
	})
}

func kazoeFixture() (recording, error) {
	var s staging
	const junk = "2468m2468s12345z"
	wall := stagedWall{
		hands: [tile.SeatCount][]tile.TileID{
			slices.Concat(s.ids(0, "23344667788p"), s.ids(1, "5p"), s.ids(2, "5p")),
			s.ids(1, junk),
			s.ids(2, junk),
			s.ids(3, junk),
		},
		draws: []stagedDraw{
			s.draw(0, s.id(0, "1m")), s.draw(1, s.id(0, "9m")), s.draw(2, s.id(1, "9m")), s.draw(3, s.id(2, "9m")),
			s.draw(0, s.id(1, "2p")),
		},
	}

	want := endsAt(result(wire.ResultTsumo, field(wire.KeyWinnerSeat, n(0))))
	return playStaged(&s, staged("kazoe", wall), want, func(g *stagedGame) {
		g.riichi(0)
		g.tsumogiri(1)
		g.tsumogiri(2)
		g.tsumogiri(3)
		g.tsumo(0)
	})
}
