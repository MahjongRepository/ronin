package main

import (
	"context"
	"slices"

	"github.com/MahjongRepository/ronin/backend/game_v2/engine/play"
	"github.com/MahjongRepository/ronin/backend/game_v2/engine/tile"
	"github.com/MahjongRepository/ronin/backend/game_v2/internal/wire"
)

func chankanRobbed(ctx context.Context, e env) ([]transcript, error) {
	var s staging
	kanTile := s.id(0, "9m")
	staged := stagedWall{
		hands: [tile.SeatCount][]tile.TileID{
			s.ids(2, "357m357p35789s12z"),
			slices.Concat(s.ids(0, "999m"), s.ids(1, "246m2468p246s")),
			s.ids(3, "357m357p35789s12z"),
			s.ids(0, "11m19p19s1234567z"),
		},
		draws: []stagedDraw{
			s.draw(0, s.id(1, "3z")), s.draw(1, s.id(1, "4z")), s.draw(2, s.id(1, "5z")), s.draw(3, s.id(1, "6z")),
			s.draw(0, s.id(1, "7z")), s.draw(1, s.id(3, "9m")),
		},
	}

	start := play.StartPosition{Scores: [tile.SeatCount]int{22000, 34000, 22000, 22000}}
	return e.play(ctx, &s, withRobber("seat-chankan-robbed", staged).from(start), func(g *seatedGame) ([]transcript, error) {
		alice, bob := g.client(player), g.client(robber)
		joinAndConfirm(g, player, robber)
		g.waitUntil(secs(4))
		alice.discard(secs(5), "discarded", s.id(1, "4z"))
		bob.discard(secs(6), "discarded", s.id(1, "6z"))
		alice.labelEvent("kan draw", wire.EventDraw)

		alice.kan(secs(7), kanTile, kanClosed)
		bob.labelEvent("chankan prompt", wire.EventCallPrompt)

		bob.ron(secs(8), "ron chosen")
		bob.labelEvent("round end", wire.EventRoundEnd)
		alice.labelEvent("round end", wire.EventRoundEnd)

		alice.dropUnseen(secs(8.25))
		bob.confirmRound(secs(9), "confirmed")
		alice.reconnect(secs(9.25))
		alice.labelSession("reconnected", gameReconnectedType)

		alice.confirmRound(secs(10.25), "confirmed")
		alice.labelEvent("next round", wire.EventRoundStarted)
		return g.transcripts("chankan_robbed", player, robber)
	})
}

func chankanPassed(ctx context.Context, e env) ([]transcript, error) {
	var s staging
	ponned := s.id(2, "6p")
	staged := stagedWall{
		hands: [tile.SeatCount][]tile.TileID{
			s.ids(2, "258m17p369s12345z"),
			slices.Concat(s.ids(0, "66p"), s.ids(1, "147m19p258s123z")),
			s.ids(3, "258m17p369s12345z"),
			s.ids(0, "123456789m45p19s"),
		},
		draws: []stagedDraw{
			s.draw(0, ponned), s.draw(2, s.id(0, "7z")), s.draw(3, s.id(1, "1s")), s.draw(0, s.id(1, "7z")),
			s.draw(1, s.id(3, "6p")),
		},
	}

	return e.play(ctx, &s, withRobber("seat-chankan-passed", staged), func(g *seatedGame) ([]transcript, error) {
		alice, bob := g.client(player), g.client(robber)
		joinAndConfirm(g, player, robber)
		g.waitUntil(secs(4))
		alice.pon(secs(5), "pon chosen", ponned, s.id(0, "6p"), s.id(1, "6p"))
		alice.discard(secs(6), "discarded", s.id(1, "1z"))
		bob.discard(secs(7), "discarded", s.id(0, "9s"))
		alice.kan(secs(8), s.id(3, "6p"), kanAdded)
		bob.labelEvent("chankan prompt", wire.EventCallPrompt)

		bob.dropUnseen(secs(8.25))
		bob.reconnect(secs(9.25))
		bob.labelSession("reconnected", gameReconnectedType)
		bob.labelEvent("prompt re-sent", wire.EventCallPrompt)

		bob.pass(secs(9.75))
		bob.labelEvent("kan", wire.EventMeld)
		return g.transcripts("chankan_passed", robber)
	})
}

func doubleRonWall(s *staging, alice []tile.TileID) stagedWall {
	return stagedWall{
		hands: [tile.SeatCount][]tile.TileID{
			s.ids(2, "258m258p258s1234z"),
			alice,
			s.ids(3, "258m258p258s1234z"),
			slices.Concat(s.ids(1, "345678m234s"), s.ids(0, "568p"), s.ids(1, "8p")),
		},
	}
}

func doubleRon(ctx context.Context, e env) ([]transcript, error) {
	var s staging
	staged := doubleRonWall(&s, s.ids(0, "234567m23p34566s"))
	staged.draws = []stagedDraw{s.draw(0, s.id(2, "4p"))}

	return e.play(ctx, &s, withRobber("seat-double-ron", staged), func(g *seatedGame) ([]transcript, error) {
		alice, bob := g.client(player), g.client(robber)
		joinAndConfirm(g, player, robber)
		g.waitUntil(secs(4))
		alice.labelEvent("ron prompt", wire.EventCallPrompt)

		alice.ron(secs(5), "ron chosen")
		bob.ron(secs(5.5), "ron chosen")
		alice.labelEvent("round end", wire.EventRoundEnd)

		alice.dropUnseen(secs(5.75))
		bob.confirmRound(secs(6.5), "confirmed")
		alice.reconnect(secs(6.75))
		alice.labelSession("reconnected", gameReconnectedType)

		alice.confirmRound(secs(7.75), "confirmed")
		alice.labelEvent("next round", wire.EventRoundStarted)
		return g.transcripts("double_ron", player)
	})
}

func finalRound(ctx context.Context, e env) ([]transcript, error) {
	var s staging
	staged := doubleRonWall(&s, s.ids(0, "11m19p19s1234567z"))
	staged.draws = []stagedDraw{s.draw(0, s.id(0, "9m"))}

	return e.play(ctx, &s, alone("seat-final-round", staged), func(g *seatedGame) ([]transcript, error) {
		alice := g.client(player)
		joinAndConfirm(g, player)
		g.waitUntil(secs(4))
		alice.labelEvent("ron prompt", wire.EventCallPrompt)

		alice.ron(secs(5), "ron chosen")
		alice.labelEvent("round end", wire.EventRoundEnd)
		alice.labelEvent("game end", wire.EventGameEnd)

		g.waitUntil(secs(6))
		return g.transcripts("final_round", player)
	})
}

func firstTurnWin(ctx context.Context, e env) ([]transcript, error) {
	var s staging
	eastWind := s.id(1, "1z")
	east1 := stagedWall{
		hands: [tile.SeatCount][]tile.TileID{
			s.ids(1, "123456789m1234p"),
			s.ids(0, "456789p13579s56z"),
			s.ids(2, "123456789m1234p"),
			s.ids(0, "123456789m123p1z"),
		},
		draws: []stagedDraw{
			s.draw(0, s.id(0, "2z")), s.draw(1, s.id(0, "3z")), s.draw(2, s.id(0, "4z")), s.draw(3, eastWind),
		},
	}
	east2 := stagedWall{
		hands: [tile.SeatCount][]tile.TileID{
			s.ids(3, "123456789m1234s"),
			slices.Concat(s.ids(0, "123456789m123p"), s.ids(1, "1p")),
			s.ids(1, "123456789m1234s"),
			s.ids(2, "123456789m1234s"),
		},
		draws:  []stagedDraw{s.draw(1, s.id(0, "4p"))},
		dealer: s.seat(1),
	}

	setup := withRobber("seat-first-turn-win", east1, east2).from(play.StartPosition{
		Scores: [tile.SeatCount]int{33000, 25000, 25000, 17000},
	})
	return e.play(ctx, &s, setup, func(g *seatedGame) ([]transcript, error) {
		alice, bob := g.client(player), g.client(robber)
		joinAndConfirm(g, player, robber)
		g.waitUntil(secs(3.5))
		alice.labelEvent("first draw", wire.EventDraw)

		alice.discard(secs(4), "discarded", s.id(0, "3z"))
		bob.labelEvent("chiihou draw", wire.EventDraw)

		bob.tsumo(secs(5), "tsumo chosen")
		bob.labelEvent("round end", wire.EventRoundEnd)
		alice.labelEvent("chiihou round end", wire.EventRoundEnd)

		alice.confirmRound(secs(7), "confirmed")
		bob.confirmRound(secs(7), "confirmed")
		alice.labelEvent("tenhou deal", wire.EventRoundStarted)
		alice.labelEvent("tenhou draw", wire.EventDraw)

		alice.tsumo(secs(8), "tsumo chosen")
		alice.labelEvent("round end", wire.EventRoundEnd)
		return g.transcripts("first_turn_win", player, robber)
	})
}
