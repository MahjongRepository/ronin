package main

import (
	"slices"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
	"github.com/MahjongRepository/ronin/backend/game/internal/wire"
)

func aiReplacements() (recording, error) {
	var s staging
	wall := stagedWall{
		hands: [tile.SeatCount][]tile.TileID{
			s.ids(2, "1m1569p1589s1234z"),
			s.ids(0, "123456789m23p11s"),
			slices.Concat(s.ids(0, "789p234567s"), s.ids(1, "5567m")),
			slices.Concat(s.ids(3, "1m1569p1589s12z"), s.ids(0, "55z")),
		},
		draws: []stagedDraw{s.draw(0, s.id(0, "6z")), s.draw(1, s.id(2, "5z")), s.draw(2, s.id(1, "4p"))},
	}
	r := staged("ai-replacements", wall)
	r.seating.absent = []int{3}

	want := thenRecord(ronResult(2, win(1)), wire.EventSeatControl, wire.Map{
		field(wire.KeySeat, n(3)), field(wire.KeyAIPlayer, n(0)),
	})
	return playStaged(&s, r, want, func(g *stagedGame) {
		g.tsumogiri(0)
		g.tsumogiri(1)

		g.leave(2)
		g.ron(1)
		g.restoreHuman(3)
		g.leave(0)

		g.confirmRound()
		g.restoreHuman(2)
		g.tsumogiri(1)
		g.tsumogiri(2)
		g.tsumogiri(3)
	})
}

func riichiAIReplacement() (recording, error) {
	var s staging
	riichiTile := s.id(0, "7z")
	wall := stagedWall{
		hands: [tile.SeatCount][]tile.TileID{
			s.ids(2, "1m1569p1589s1234z"),
			slices.Concat(s.ids(0, "123m456789p349s"), s.ids(1, "9s")),
			slices.Concat(s.ids(0, "456789m123p56z"), s.ids(1, "7z"), s.ids(2, "7z")),
			s.ids(3, "1m1569p1589s1234z"),
		},
		draws: []stagedDraw{
			s.draw(0, s.id(3, "9m")), s.draw(1, riichiTile), s.draw(2, s.id(1, "5m")), s.draw(3, s.id(1, "9m")),
			s.draw(0, s.id(1, "8m")), s.draw(1, s.id(0, "5s")),
		},
	}

	want := endsAt(result(wire.ResultTsumo, field(wire.KeyWinnerSeat, n(1))))
	return playStaged(&s, staged("riichi-ai-replacement", wall), want, func(g *stagedGame) {
		g.tsumogiri(0)
		g.riichi(1)
		g.leave(2)
		g.tsumogiri(3)
		g.tsumogiri(0)
		g.tsumo(1)
	})
}

func aiDealerAbsent() (recording, error) {
	var s staging
	wall := stagedWall{
		hands: [tile.SeatCount][]tile.TileID{
			s.ids(1, "147m147p147s1234z"),
			s.ids(2, "258m258p258s1234z"),
			slices.Concat(s.ids(0, "123456789m234p"), s.ids(0, "5s")),
			s.ids(3, "369m369p369s1234z"),
		},
		draws: []stagedDraw{
			s.draw(0, s.id(0, "5z")), s.draw(1, s.id(0, "6z")), s.draw(2, s.id(0, "7z")), s.draw(3, s.id(1, "5z")),
			s.draw(0, s.id(1, "6z")), s.draw(1, s.id(1, "7z")), s.draw(2, s.id(1, "5s")),
		},
	}
	r := staged("ai-dealer-absent", wall)
	r.seating = seating{players: []string{"Alice", "Bob", "Charlie"}, absent: []int{1, 3}}

	want := thenRecord(result(wire.ResultTsumo, field(wire.KeyWinnerSeat, n(2))),
		wire.EventRoundStarted, wire.Map{field(wire.KeyDealer, n(1))})
	return playStaged(&s, r, want, func(g *stagedGame) {
		g.tsumogiri(2)
		g.tsumo(2)
		g.confirmRound()
	})
}
