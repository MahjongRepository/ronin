package main

import (
	"context"
	"slices"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
	"github.com/MahjongRepository/ronin/backend/game/internal/wire"
)

const anchorCharlie = "Charlie"

func anchorEast1(s *staging) stagedWall {
	return stagedWall{
		hands: [tile.MaxSeats][]tile.TileID{
			s.ids(0, "123456789m1234p"),
			s.ids(1, "13579m24689p129s"),
			s.ids(2, "2468m13579p3469s"),
			slices.Concat(s.ids(3, "234567m2345p67s"), s.ids(2, "2p")),
		},
		draws: []stagedDraw{
			s.draw(0, s.id(0, "4z")), s.draw(1, s.id(0, "3z")), s.draw(2, s.id(0, "2z")), s.draw(3, s.id(0, "6z")),
			s.draw(0, s.id(1, "5s")),
		},
	}
}

func anchorEast2(s *staging) stagedWall {
	turns := [][]play.Option[tile.TileID]{
		{some(s.id(0, "3z")), some(s.id(2, "2p")), some(s.id(0, "6z")), some(s.id(2, "9m"))},
		{some(s.id(2, "7z")), {}, some(s.id(1, "6p")), some(s.id(2, "1s"))},
		{some(s.id(0, "7m")), some(s.id(1, "3z")), some(s.id(1, "9s")), some(s.id(2, "5z"))},
		{some(s.id(1, "5s")), some(s.id(3, "9p")), some(s.id(1, "2p")), some(s.id(0, "4s"))},
		{some(s.id(0, "1s")), some(s.id(1, "1z")), some(s.id(2, "9p")), some(s.id(2, "3z"))},
		{some(s.id(1, "6z")), some(s.id(2, "3p")), some(s.id(1, "4m")), some(s.id(0, "9s"))},
		{some(s.id(1, "9p")), some(s.id(3, "9s")), some(s.id(1, "4z")), some(s.id(2, "2s"))},
		{some(s.id(0, "2s")), some(s.id(3, "4p")), some(s.id(2, "3s")), some(s.id(3, "7z"))},
		{some(s.id(1, "2z")), some(s.id(1, "5z")), some(s.id(1, "6m")), some(s.id(0, "6s"))},
		{some(s.id(0, "6p")), some(s.id(2, "5s")), some(s.id(1, "1p")), some(s.id(0, "3s"))},
		{some(s.id(0, "7s"))},
	}
	order := []int{1, 2, 3, 0}
	var draws []stagedDraw
	for _, round := range turns {
		for i, drawn := range round {
			if drawn.OK {
				draws = append(draws, s.draw(order[i], drawn.Value))
			}
		}
	}

	return stagedWall{
		hands: [tile.MaxSeats][]tile.TileID{
			s.ids(3, "1234567m23567p8s"),
			slices.Concat(s.ids(0, "23469m134p58s4z"), s.ids(1, "5m5p")),
			slices.Concat(s.ids(2, "136m458p679s"), s.ids(0, "257z"), s.ids(1, "7z")),
			slices.Concat(s.ids(1, "123789m7p1234s"), s.ids(0, "9p1z")),
		},
		draws:  draws,
		dealer: s.seat(1),
	}
}

func some(id tile.TileID) play.Option[tile.TileID] {
	return play.Some(id)
}

type anchorMove struct {
	client *seatClient
	pon    play.Option[[2]tile.TileID]
	riichi bool
	id     tile.TileID
}

func anchor(ctx context.Context, e env) ([]transcript, error) {
	var s staging
	east1, east2 := anchorEast1(&s), anchorEast2(&s)

	setup := gameSetup{
		gameID: "seat-anchor", players: []string{player, robber, anchorCharlie}, rounds: []stagedWall{east1, east2},
		stage: stagedThenSeeded,
	}
	return e.play(ctx, &s, setup, func(g *seatedGame) ([]transcript, error) {
		alice, bob, charlie := g.client(player), g.client(robber), g.client(anchorCharlie)
		for _, c := range []*seatClient{alice, bob, charlie} {
			c.join()
		}

		for _, c := range []*seatClient{alice, bob, charlie} {
			c.confirmRound(startConfirmedAt, "")
		}

		alice.discard(secs(3.5), "", s.id(0, "3z"))
		charlie.discard(secs(4), "", s.id(0, "2z"))
		bob.discard(secs(4.5), "", s.id(0, "6z"))

		bob.ron(secs(5), "")
		alice.confirmRound(secs(5.5), "")
		bob.confirmRound(secs(5.5), "")
		charlie.confirmRound(secs(6), "")
		alice.labelEvent("east 2 dealt", wire.EventRoundStarted)

		moves := []anchorMove{
			{client: alice, id: s.id(0, "4z")},
			{client: charlie, id: s.id(0, "2z")},
			{client: bob, id: s.id(0, "1z")},
			{client: alice, id: s.id(2, "7z")},
			{client: charlie, id: s.id(2, "7z"), pon: play.Some([2]tile.TileID{s.id(0, "7z"), s.id(1, "7z")})},
			{client: charlie, id: s.id(0, "5z")},
			{client: bob, id: s.id(1, "1s")},
			{client: alice, id: s.id(0, "1p")},
			{client: charlie, id: s.id(1, "3z")},
			{client: bob, id: s.id(1, "9s")},
			{client: alice, id: s.id(0, "3z")},
			{client: charlie, id: s.id(3, "9p")},
			{client: bob, id: s.id(1, "2p")},
			{client: alice, id: s.id(0, "1s")},
			{client: charlie, id: s.id(1, "1z")},
			{client: bob, id: s.id(0, "6z"), riichi: true},
			{client: alice, id: s.id(1, "6z")},
			{client: charlie, id: s.id(2, "3p")},
			{client: bob, id: s.id(1, "4m")},
			{client: alice, id: s.id(1, "9p")},
			{client: charlie, id: s.id(3, "9s")},
			{client: bob, id: s.id(1, "4z")},
			{client: alice, id: s.id(0, "2s")},
			{client: charlie, id: s.id(3, "4p")},
			{client: bob, id: s.id(2, "3s")},
			{client: alice, id: s.id(1, "2z")},
			{client: charlie, id: s.id(1, "5z")},
			{client: bob, id: s.id(1, "6m")},
		}

		at := secs(6.5)
		for _, m := range moves {
			switch {
			case m.pon.OK:
				m.client.pon(at, "", m.id, m.pon.Value[0], m.pon.Value[1])
			case m.riichi:
				m.client.riichi(at, "", m.id)
			default:
				m.client.discard(at, "", m.id)
			}

			at += secs(0.5)
		}

		alice.labelEvent("own turn", wire.EventDraw)

		alice.discard(at, "discarded", s.id(0, "9m"))
		charlie.discard(at+secs(0.5), "", s.id(2, "5s"))
		alice.labelEvent("call offer", wire.EventCallPrompt)

		alice.pass(at + secs(1.5))
		bob.discard(at+secs(2), "", s.id(1, "1p"))
		alice.labelEvent("riichi offer", wire.EventDraw)
		return g.transcripts(player)
	})
}
