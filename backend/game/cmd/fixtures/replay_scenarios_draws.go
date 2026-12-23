package main

import (
	"errors"
	"slices"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
	"github.com/MahjongRepository/ronin/backend/game/internal/wire"
)

func playTripleRon(id string, ruleset play.Ruleset, roundEnd wire.Map) (recording, error) {
	var s staging
	discard := s.id(2, "3p")
	wall := stagedWall{
		hands: [tile.MaxSeats][]tile.TileID{
			slices.Concat(s.ids(0, "12347z"), s.ids(1, "1234z"), s.ids(2, "1234z")),
			slices.Concat(s.ids(0, "123456789m12p5z"), s.ids(1, "5z")),
			slices.Concat(s.ids(0, "45p123456789s6z"), s.ids(1, "6z")),
			slices.Concat(s.ids(1, "234567m345p678s"), s.ids(0, "6p")),
		},
		draws: []stagedDraw{s.draw(0, discard)},
	}

	r := staged(id, wall)
	r.ruleset = ruleset
	return playStaged(&s, r, endsAt(roundEnd), func(g *stagedGame) {
		g.discard(0, discard)
		g.ron(1, 2, 3)
	})
}

func tripleRonFixture() (recording, error) {
	return playTripleRon("triple-ron", play.RulesetRonin4P, ronResult(0, win(1), win(2), win(3)))
}

func tripleRonAbort() (recording, error) {
	return playTripleRon("triple-ron-abort", play.RulesetTenhou4P,
		aborted(wire.AbortTripleRon, field(wire.KeyRonCallers, ints(1, 2, 3))))
}

func riichiToExhaustiveDraw(s *staging, r stagedReplay, want outcome, after func(g *stagedGame)) (recording, error) {
	r.wall = stagedWall{
		hands: [tile.MaxSeats][]tile.TileID{
			slices.Concat(s.ids(0, "777z"), s.ids(0, "147m147p258s1z")),
			slices.Concat(s.ids(1, "123456789p111s"), s.ids(3, "7z")),
			slices.Concat(s.ids(2, "234567m345678s"), s.ids(3, "6z")),
			slices.Concat(s.ids(0, "666z"), s.ids(3, "258m258p369s2z")),
		},
	}
	return playStaged(s, r, want, func(g *stagedGame) {
		g.tsumogiri(0)
		g.riichi(1)
		g.tsumogiriToRoundEnd()
		after(g)
	})
}

func twoTenpaiDraw() wire.Map {
	return result(wire.ResultExhaustiveDraw,
		field(wire.KeyTenpaiSeats, ints(1, 2)), field(wire.KeyNotenSeats, ints(0, 3)))
}

func exhaustiveTenpai() (recording, error) {
	var s staging
	want := thenRecord(twoTenpaiDraw(), wire.EventRoundStarted, wire.Map{
		field(wire.KeyDealer, n(1)), field(wire.KeyHonba, n(1)), field(wire.KeyRiichiSticks, n(1)),
	})
	return riichiToExhaustiveDraw(&s, staged("exhaustive-tenpai", stagedWall{}), want, (*stagedGame).confirmRound)
}

func leftoverRiichi() (recording, error) {
	var s staging
	r := staged("leftover-riichi", stagedWall{})
	r.start = play.Some(play.StartPosition{Scores: [tile.MaxSeats]int{25000, 25000, 49000, 1000}})
	want := thenRecord(twoTenpaiDraw(), wire.EventGameEnd, wire.Map{
		field(wire.KeyWinnerSeat, n(2)), field(wire.KeyLeftoverBonus, n(10)), field(wire.KeyLeftoverRiichi, n(1)),
	})
	return riichiToExhaustiveDraw(&s, r, want, func(*stagedGame) {})
}

func nagashiFixture() (recording, error) {
	var s staging
	const nagashiSeat = 1
	hands := [tile.MaxSeats][]tile.TileID{
		slices.Concat(s.ids(0, "555z"), s.ids(0, "258m258p258s1z")),
		s.ids(1, "23468m2468p2468s"),
		s.ids(2, "2468m2468p2468s2z"),
		slices.Concat(s.ids(3, "234567m234567s"), s.ids(3, "5z")),
	}

	var dealt [tile.TileIDCount]bool
	for _, hand := range hands {
		for _, id := range hand {
			dealt[id.Index()] = true
		}
	}

	drawCount := liveWallSize(tile.FourPlayer) - firstDrawSlot(tile.FourPlayer)
	drawSeats := make([]int, 0, drawCount)
	for i := range drawCount {
		drawSeats = append(drawSeats, i%tile.MaxSeats)
	}

	var undealt, qualifying, others []tile.TileID
	for _, id := range tile.AllTileIDs() {
		if !dealt[id.Index()] {
			undealt = append(undealt, id)
		}
	}

	for _, id := range undealt {
		if id.Kind().IsTerminalOrHonor() && len(qualifying) < countOf(drawSeats, nagashiSeat) {
			qualifying = append(qualifying, id)
			continue
		}

		others = append(others, id)
	}

	if len(others) < len(drawSeats)-len(qualifying) {
		return recording{}, errors.New("nagashi: the wall holds too few draws")
	}

	draws := make([]stagedDraw, 0, len(drawSeats))
	for _, seat := range drawSeats {
		pool := &others
		if seat == nagashiSeat {
			pool = &qualifying
		}

		draws = append(draws, s.draw(seat, (*pool)[0]))
		*pool = (*pool)[1:]
	}

	want := endsAt(result(wire.ResultExhaustiveDraw, field(wire.KeyQualifyingSeats, ints(nagashiSeat))))
	return playStaged(&s, staged("nagashi", stagedWall{hands: hands, draws: draws}), want, func(g *stagedGame) {
		g.tsumogiriToRoundEnd()
	})
}

func countOf(seats []int, seat int) int {
	count := 0
	for _, s := range seats {
		if s == seat {
			count++
		}
	}

	return count
}

func kyuushuFixture() (recording, error) {
	var s staging
	wall := stagedWall{
		hands: [tile.MaxSeats][]tile.TileID{
			slices.Concat(s.ids(1, "258m258p258s567z"), s.ids(1, "4m")),
			s.ids(0, "12349m19p19s1234z"),
			slices.Concat(s.ids(2, "258m258p258s567z"), s.ids(2, "4m")),
			slices.Concat(s.ids(3, "258m258p258s567z"), s.ids(3, "4m")),
		},
		draws: []stagedDraw{s.draw(0, s.id(0, "6z")), s.draw(1, s.id(0, "5z"))},
	}

	want := endsAt(aborted(wire.AbortNineTerminals, field(wire.KeySeat, n(1))))
	return playStaged(&s, staged("kyuushu", wall), want, func(g *stagedGame) {
		g.tsumogiri(0)
		g.kyuushu(1)
	})
}

func fourWindsRiichi() (recording, error) {
	var s staging
	winds := s.ids(0, "1111z")
	wall := stagedWall{
		draws: []stagedDraw{
			s.draw(0, s.id(0, "2z")), s.draw(1, s.id(1, "2z")), s.draw(2, s.id(2, "2z")), s.draw(3, s.id(0, "4p")),
		},
	}
	if len(winds) == tile.MaxSeats {
		for seat := range tile.MaxSeats - 1 {
			wall.hands[seat] = slices.Concat(winds[seat:seat+1], s.ids(seat+1, "258m169p258s567z"))
		}

		wall.hands[tile.MaxSeats-1] = slices.Concat(s.ids(0, "123456789m223p"), winds[tile.MaxSeats-1:])
	}

	want := endsAt(aborted(wire.AbortFourWinds))
	return playStaged(&s, staged("four-winds-riichi", wall), want, func(g *stagedGame) {
		for seat := range tile.MaxSeats - 1 {
			g.discard(seat, winds[seat])
		}

		g.riichiOn(tile.MaxSeats-1, winds[tile.MaxSeats-1])
	})
}

func fourRiichi() (recording, error) {
	var s staging
	wall := stagedWall{
		hands: [tile.MaxSeats][]tile.TileID{
			s.ids(0, "123456789m23p55z"),
			s.ids(1, "123456789m23s66z"),
			s.ids(2, "123456789p67s77z"),
			slices.Concat(s.ids(3, "67p123456789s"), s.ids(2, "55z")),
		},
		draws: []stagedDraw{s.draw(0, s.id(0, "1z")), s.draw(1, s.id(0, "2z")), s.draw(2, s.id(0, "3z")), s.draw(3, s.id(0, "4z"))},
	}

	want := endsAt(aborted(wire.AbortFourRiichi))
	return playStaged(&s, staged("four-riichi", wall), want, func(g *stagedGame) {
		for seat := range tile.MaxSeats {
			g.riichi(seat)
		}
	})
}

func fourKans() (recording, error) {
	var s staging
	openKanTile := s.id(3, "7p")
	wall := stagedWall{
		hands: [tile.MaxSeats][]tile.TileID{
			slices.Concat(s.ids(0, "11112222m"), s.ids(0, "19p19s1z")),
			slices.Concat(s.ids(0, "3333777p"), s.ids(1, "2468s23z")),
			s.ids(2, "369m258p369s4567z"),
			s.ids(3, "369m258p369s4567z"),
		},
		draws:   []stagedDraw{s.draw(0, s.id(0, "2z")), s.draw(1, s.id(2, "3z")), s.draw(2, openKanTile)},
		rinshan: []tile.TileID{s.id(0, "8m"), s.id(1, "8m"), s.id(0, "6p"), s.id(0, "4p")},
	}

	want := endsAt(aborted(wire.AbortFourKans))
	return playStaged(&s, staged("four-kans", wall), want, func(g *stagedGame) {
		g.kan(0, s.id(0, "1m"), play.KanClosed)
		g.kan(0, s.id(0, "2m"), play.KanClosed)
		g.tsumogiri(0)

		g.kan(1, s.id(0, "3p"), play.KanClosed)
		g.tsumogiri(1)
		g.tsumogiri(2)

		g.kan(1, openKanTile, play.KanOpen)
		g.tsumogiri(1)
	})
}
