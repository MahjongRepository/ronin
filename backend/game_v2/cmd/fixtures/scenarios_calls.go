package main

import (
	"context"
	"slices"

	"github.com/MahjongRepository/ronin/backend/game_v2/engine/tile"
	"github.com/MahjongRepository/ronin/backend/game_v2/internal/wire"
)

func callPrompt(ctx context.Context, e env) ([]transcript, error) {
	var s staging
	called := s.id(0, "3m")
	staged := stagedWall{
		hands: [tile.SeatCount][]tile.TileID{
			s.ids(3, "1245689m13579p1s"),
			slices.Concat(s.ids(0, "12m"), s.ids(1, "333m"), s.ids(0, "4m678p2s7s"), s.ids(1, "7s"), s.ids(0, "3z")),
			s.ids(2, "1245689m24689p2s"),
			s.ids(1, "12456m1359p4569s"),
		},
		draws: []stagedDraw{
			s.draw(0, called), s.draw(2, s.id(2, "7s")), s.draw(3, s.id(0, "7z")), s.draw(0, s.id(0, "6z")),
			s.draw(1, s.id(0, "1s")),
		},
	}

	return e.play(ctx, &s, alone("seat-call-prompt", staged), func(g *seatedGame) ([]transcript, error) {
		alice := g.client(player)
		joinAndConfirm(g, player)
		g.waitUntil(secs(4))
		alice.labelEvent("dealt", wire.EventRoundStarted)
		alice.labelEvent("prompt", wire.EventCallPrompt)

		alice.chi(secs(5), "chi chosen", called, s.id(0, "1m"), s.id(0, "2m"))
		alice.labelEvent("turn", wire.EventTurn)

		alice.dropUnseen(secs(6))
		alice.reconnect(secs(7))
		alice.labelSession("reconnected", gameReconnectedType)
		alice.labelEvent("turn re-sent", wire.EventTurn)

		alice.discard(secs(12), "discarded", s.id(0, "3z"))
		alice.labelEvent("pon prompt", wire.EventCallPrompt)
		alice.labelEvent("seat 2 drew", wire.EventDrawNotice)

		alice.pass(secs(14))
		alice.labelEvent("next turn", wire.EventDraw)
		return g.transcripts("call_prompt", player)
	})
}

func chiPrompt(ctx context.Context, e env) ([]transcript, error) {
	var s staging
	staged := stagedWall{
		hands: [tile.SeatCount][]tile.TileID{
			s.ids(3, "1245689m13579p1s"),
			s.ids(0, "459m2468p1357s34z"),
			s.ids(2, "1245689m24689p2s"),
			s.ids(1, "12456m1359p4569s"),
		},
		draws: []stagedDraw{s.draw(0, s.id(0, "3m")), s.draw(1, s.id(0, "7z"))},
	}

	return e.play(ctx, &s, alone("seat-chi-prompt", staged), func(g *seatedGame) ([]transcript, error) {
		alice := g.client(player)
		joinAndConfirm(g, player)
		g.waitUntil(secs(4))
		alice.labelEvent("prompt", wire.EventCallPrompt)

		alice.pass(secs(5))
		alice.labelEvent("turn", wire.EventDraw)
		return g.transcripts("chi_prompt", player)
	})
}

func redFivePon(ctx context.Context, e env) ([]transcript, error) {
	var s staging
	fives := s.ids(0, "5555m")
	staged := stagedWall{
		hands: [tile.SeatCount][]tile.TileID{
			s.ids(3, "124689m13579p1s1z"),
			slices.Concat(fives[:3], s.ids(0, "2468p1357s34z")),
			s.ids(2, "124689m24689p2s2z"),
			s.ids(1, "1246m1359p4569s1z"),
		},
		draws: []stagedDraw{s.draw(0, fives[3])},
	}

	return e.play(ctx, &s, alone("seat-red-five-pon", staged), func(g *seatedGame) ([]transcript, error) {
		alice := g.client(player)
		joinAndConfirm(g, player)
		g.waitUntil(secs(4))
		alice.labelEvent("prompt", wire.EventCallPrompt)

		alice.pon(secs(5), "pon chosen", fives[3], fives[1], fives[2])
		alice.labelEvent("turn", wire.EventTurn)
		return g.transcripts("red_five_pon", player)
	})
}

func ronCall(ctx context.Context, e env) ([]transcript, error) {
	var s staging
	staged := stagedWall{
		hands: [tile.SeatCount][]tile.TileID{
			s.ids(3, "1245689m13579p1s"),
			slices.Concat(s.ids(0, "45m123456789p"), s.ids(1, "33m")),
			s.ids(2, "1245689m24689p2s"),
			s.ids(1, "12456m1359p4569s"),
		},
		draws: []stagedDraw{s.draw(0, s.id(0, "3m")), s.draw(1, s.id(0, "7z"))},
	}

	return e.play(ctx, &s, alone("seat-ron-call", staged), func(g *seatedGame) ([]transcript, error) {
		alice := g.client(player)
		joinAndConfirm(g, player)
		g.waitUntil(secs(4))
		alice.labelEvent("prompt", wire.EventCallPrompt)

		alice.pass(secs(5))
		alice.labelEvent("turn", wire.EventDraw)
		return g.transcripts("ron_call", player)
	})
}

func addedKan(ctx context.Context, e env) ([]transcript, error) {
	var s staging
	chun := s.id(2, "7z")
	junk := s.id(0, "4z")
	staged := stagedWall{
		hands: [tile.SeatCount][]tile.TileID{
			s.ids(3, "156789m1234p123s"),
			slices.Concat(s.ids(0, "77z"), s.ids(0, "234m78s"), s.ids(1, "567p"), s.ids(1, "55s"), []tile.TileID{junk}),
			s.ids(2, "156789m1234p123s"),
			s.ids(1, "156789m1234p123s"),
		},
		draws: []stagedDraw{
			s.draw(0, chun), s.draw(2, s.id(0, "1z")), s.draw(3, s.id(0, "2z")), s.draw(0, s.id(0, "3z")),
			s.draw(1, s.id(3, "7z")),
		},
	}

	return e.play(ctx, &s, alone("seat-added-kan", staged), func(g *seatedGame) ([]transcript, error) {
		alice := g.client(player)
		joinAndConfirm(g, player)
		g.waitUntil(secs(4))

		alice.pon(secs(5), "pon chosen", chun, s.id(0, "7z"), s.id(1, "7z"))
		alice.discard(secs(6), "discarded", junk)
		g.waitUntil(secs(12))
		alice.labelEvent("kan offer", wire.EventDraw)
		return g.transcripts("added_kan", player)
	})
}

func fullTurn(ctx context.Context, e env) ([]transcript, error) {
	var s staging
	staged := stagedWall{
		hands: [tile.SeatCount][]tile.TileID{
			s.ids(3, "1245689m13579p1s"),
			slices.Concat(s.ids(0, "3333m"), s.ids(0, "45m456789p9s")),
			s.ids(2, "1245689m24689p2s"),
			s.ids(1, "12456m1359p4569s"),
		},
		draws: []stagedDraw{
			s.draw(0, s.id(0, "7z")), s.draw(1, s.id(0, "6z")), s.draw(2, s.id(0, "3z")), s.draw(3, s.id(0, "2z")),
			s.draw(0, s.id(0, "1z")), s.draw(1, s.id(2, "9s")),
		},
	}

	return e.play(ctx, &s, alone("seat-full-turn", staged), func(g *seatedGame) ([]transcript, error) {
		alice := g.client(player)
		joinAndConfirm(g, player)
		g.waitUntil(secs(4))

		alice.discard(secs(5), "discarded", s.id(0, "6z"))
		g.waitUntil(secs(12))
		alice.labelEvent("win offer", wire.EventDraw)
		return g.transcripts("full_turn", player)
	})
}

func kanChoice(ctx context.Context, e env) ([]transcript, error) {
	var s staging
	staged := stagedWall{
		hands: [tile.SeatCount][]tile.TileID{
			s.ids(1, "2345678m12p1346s"),
			slices.Concat(s.ids(0, "1111m"), s.ids(0, "999p"), s.ids(0, "246p258s")),
			s.ids(2, "2345678m12p1346s"),
			s.ids(3, "2345678m12p1346s"),
		},
		draws:   []stagedDraw{s.draw(0, s.id(0, "1z")), s.draw(1, s.id(3, "9p"))},
		rinshan: []tile.TileID{s.id(0, "4z")},
	}

	return e.play(ctx, &s, alone("seat-kan-choice", staged), func(g *seatedGame) ([]transcript, error) {
		alice := g.client(player)
		joinAndConfirm(g, player)
		g.waitUntil(secs(4))
		alice.labelEvent("dealt", wire.EventRoundStarted)
		alice.labelEvent("kan offer", wire.EventDraw)

		alice.kan(secs(5), s.id(0, "9p"), kanClosed)
		alice.labelEvent("rinshan", wire.EventDraw)
		return g.transcripts("kan_choice", player)
	})
}
