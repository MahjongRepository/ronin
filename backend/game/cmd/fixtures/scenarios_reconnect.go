package main

import (
	"context"
	"slices"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
	"github.com/MahjongRepository/ronin/backend/game/internal/wire"
)

func ownTurnWall(s *staging) stagedWall {
	return stagedWall{
		hands: [tile.SeatCount][]tile.TileID{
			s.ids(3, "2456789m19p1234s"),
			slices.Concat(s.ids(0, "111m"), s.ids(0, "234p"), s.ids(1, "567p"), s.ids(0, "78s"), s.ids(1, "55s")),
			s.ids(2, "2345678m123p123s"),
			s.ids(1, "2345678m189p123s"),
		},
		draws: []stagedDraw{
			s.draw(0, s.id(0, "2z")), s.draw(1, s.id(3, "1m")), s.draw(2, s.id(0, "6s")), s.draw(3, s.id(0, "3z")),
			s.draw(0, s.id(0, "6z")), s.draw(1, s.id(0, "9s")),
		},
		rinshan: []tile.TileID{s.id(0, "4z")},
	}
}

func ownTurn(ctx context.Context, e env) ([]transcript, error) {
	var s staging
	staged := ownTurnWall(&s)

	return e.play(ctx, &s, alone("seat-own-turn", staged), func(g *seatedGame) ([]transcript, error) {
		alice := g.client(player)
		joinAndConfirm(g, player)
		alice.labelEvent("game started", wire.EventGameStarted)
		alice.labelEvent("dealt", wire.EventRoundStarted)

		alice.dropUnseen(secs(3.5))
		alice.labelEvent("first draw", wire.EventDraw)

		alice.reconnect(secs(4.5))
		alice.labelSession("reconnected", gameReconnectedType)
		alice.labelEvent("draw re-sent", wire.EventDraw)

		alice.kan(secs(5), s.id(0, "1m"), kanClosed)
		alice.labelEvent("rinshan", wire.EventDraw)

		alice.riichi(secs(11), "riichi chosen", s.id(0, "4z"))
		alice.labelEvent("ron prompt", wire.EventCallPrompt)

		alice.pass(secs(13))
		alice.labelEvent("furiten", wire.EventFuriten)
		alice.labelEvent("tsumo draw", wire.EventDraw)

		alice.tsumo(secs(15), "tsumo chosen")
		alice.labelEvent("round end", wire.EventRoundEnd)

		alice.confirmRound(secs(16), "confirmed")
		alice.labelEvent("next round", wire.EventRoundStarted)
		alice.labelEvent("dealer draw", wire.EventDraw)
		return g.transcripts(player)
	})
}

func riichiKan(ctx context.Context, e env) ([]transcript, error) {
	var s staging
	declaration := s.id(0, "4z")
	staged := ownTurnWall(&s)
	staged.draws = []stagedDraw{
		s.draw(0, s.id(0, "2z")), s.draw(1, declaration), s.draw(2, s.id(0, "3z")), s.draw(3, s.id(0, "6z")),
		s.draw(0, s.id(0, "7z")), s.draw(1, s.id(3, "1m")),
	}
	staged.rinshan = []tile.TileID{s.id(0, "9s")}

	return e.play(ctx, &s, alone("seat-riichi-kan", staged), func(g *seatedGame) ([]transcript, error) {
		alice := g.client(player)
		joinAndConfirm(g, player)
		g.waitUntil(secs(4))
		alice.labelEvent("riichi offer", wire.EventDraw)

		alice.riichi(secs(5), "riichi chosen", declaration)
		alice.labelEvent("kan offer", wire.EventDraw)

		alice.kan(secs(6), s.id(0, "1m"), kanClosed)
		alice.labelEvent("tsumo draw", wire.EventDraw)
		return g.transcripts(player)
	})
}

func bankReconnect(ctx context.Context, e env) ([]transcript, error) {
	var s staging
	staged := ownTurnWall(&s)

	return e.play(ctx, &s, alone("seat-bank-reconnect", staged), func(g *seatedGame) ([]transcript, error) {
		alice := g.client(player)
		joinAndConfirm(g, player)
		g.waitUntil(secs(4))
		alice.labelEvent("first draw", wire.EventDraw)

		alice.dropUnseen(secs(8.5))
		alice.reconnect(secs(9.5))
		alice.labelSession("reconnected", gameReconnectedType)
		alice.labelEvent("draw re-sent", wire.EventDraw)

		alice.discard(secs(11), "discarded", s.id(3, "1m"))
		return g.transcripts(player)
	})
}

func reconnect(ctx context.Context, e env) ([]transcript, error) {
	var s staging
	haku := s.id(2, "5z")
	junk := s.id(0, "4z")
	staged := stagedWall{
		hands: [tile.SeatCount][]tile.TileID{
			s.ids(3, "156789m1234p123s"),
			slices.Concat(s.ids(0, "55z"), s.ids(0, "234m78s"), s.ids(1, "567p"), s.ids(1, "55s"), []tile.TileID{junk}),
			s.ids(2, "156789m1234p123s"),
			s.ids(1, "156789m1234p123s"),
		},
		draws: []stagedDraw{s.draw(0, haku), s.draw(2, s.id(0, "6s"))},
	}

	return e.play(ctx, &s, alone("seat-reconnect", staged), func(g *seatedGame) ([]transcript, error) {
		alice := g.client(player)
		joinAndConfirm(g, player)
		g.waitUntil(secs(4))
		alice.labelEvent("prompt", wire.EventCallPrompt)

		alice.dropUnseen(secs(4.5))
		alice.reconnect(secs(5.5))
		alice.labelSession("reconnected", gameReconnectedType)
		alice.labelEvent("prompt re-sent", wire.EventCallPrompt)

		alice.pon(secs(6.5), "pon chosen", haku, s.id(0, "5z"), s.id(1, "5z"))
		alice.labelEvent("turn", wire.EventTurn)

		alice.discard(secs(8), "discarded", junk)
		alice.labelEvent("ron prompt", wire.EventCallPrompt)

		alice.ron(secs(10), "ron chosen")
		alice.labelEvent("round end", wire.EventRoundEnd)

		alice.replacedByAnotherTab(secs(10.5), "replaced")
		return g.transcripts(player)
	})
}

func riichiReconnect(ctx context.Context, e env) ([]transcript, error) {
	var s staging
	staged := ownTurnWall(&s)

	setup := alone("seat-riichi-reconnect", staged).from(south1())
	return e.play(ctx, &s, setup, func(g *seatedGame) ([]transcript, error) {
		alice := g.client(player)
		joinAndConfirm(g, player)
		g.waitUntil(secs(4))
		alice.labelEvent("first draw", wire.EventDraw)

		alice.riichi(secs(5), "riichi chosen", s.id(0, "1m"))
		alice.labelEvent("riichi accepted", wire.EventRiichiDeclared)
		alice.labelEvent("ron prompt", wire.EventCallPrompt)

		alice.dropUnseen(secs(5.5))
		alice.reconnect(secs(6.5))
		alice.labelSession("reconnected", gameReconnectedType)
		alice.labelEvent("ron prompt re-sent", wire.EventCallPrompt)

		alice.ron(secs(7), "ron chosen")
		alice.labelEvent("round end", wire.EventRoundEnd)

		g.waitUntil(secs(18))
		alice.labelEvent("next round", wire.EventRoundStarted)

		g.waitUntil(secs(6000))
		alice.labelEvent("game end", wire.EventGameEnd)
		return g.transcripts(player)
	})
}

func furitenReconnect(ctx context.Context, e env) ([]transcript, error) {
	var s staging
	staged := ownTurnWall(&s)

	return e.play(ctx, &s, alone("seat-furiten-reconnect", staged), func(g *seatedGame) ([]transcript, error) {
		alice := g.client(player)
		joinAndConfirm(g, player)
		g.waitUntil(secs(4))
		alice.labelEvent("first draw", wire.EventDraw)

		alice.riichi(secs(5), "riichi chosen", s.id(0, "1m"))
		alice.labelEvent("riichi accepted", wire.EventRiichiDeclared)
		alice.labelEvent("ron prompt", wire.EventCallPrompt)

		alice.pass(secs(6))
		alice.labelEvent("furiten", wire.EventFuriten)
		alice.labelEvent("tsumo draw", wire.EventDraw)

		alice.dropUnseen(secs(7))
		alice.reconnect(secs(8))
		alice.labelSession("reconnected", gameReconnectedType)
		alice.labelEvent("tsumo draw re-sent", wire.EventDraw)

		alice.tsumo(secs(9), "furiten tsumo chosen")
		alice.labelEvent("round end", wire.EventRoundEnd)

		alice.confirmRound(secs(10), "confirmed")
		alice.labelEvent("next round", wire.EventRoundStarted)
		return g.transcripts(player)
	})
}

func kyuushuWall(s *staging) stagedWall {
	return stagedWall{
		hands: [tile.SeatCount][]tile.TileID{
			s.ids(2, "258m258p258s1234z"),
			s.ids(0, "159m159p159s1234z"),
			s.ids(3, "258m258p258s1234z"),
			s.ids(1, "2345678m2346p23s"),
		},
		draws: []stagedDraw{s.draw(0, s.id(0, "5z")), s.draw(1, s.id(1, "5z"))},
	}
}

func resyncBeforeDeal(ctx context.Context, e env) ([]transcript, error) {
	var s staging
	staged := kyuushuWall(&s)

	return e.play(ctx, &s, alone("seat-resync-before-deal", staged), func(g *seatedGame) ([]transcript, error) {
		alice := g.client(player)
		alice.join()
		alice.labelEvent("game started", wire.EventGameStarted)
		alice.labelEvent("dealt", wire.EventRoundStarted)

		alice.resync(secs(1), "resync asked", "")
		alice.labelSession("start snapshot", gameReconnectedType)

		g.waitUntil(startConfirmTimeout + secs(1))
		alice.labelEvent("first draw", wire.EventDraw)
		return g.transcripts(player)
	})
}

func resync(ctx context.Context, e env) ([]transcript, error) {
	var s staging
	staged := kyuushuWall(&s)

	return e.play(ctx, &s, alone("seat-resync", staged), func(g *seatedGame) ([]transcript, error) {
		alice := g.client(player)
		joinAndConfirm(g, player)
		alice.labelSession("joined", gameJoinedType)
		alice.labelEvent("game started", wire.EventGameStarted)

		g.waitUntil(secs(4))
		alice.labelEvent("dealt", wire.EventRoundStarted)
		alice.labelEvent("first draw", wire.EventDraw)

		alice.resync(secs(4), "turn resync asked", "")
		alice.labelSession("turn snapshot", gameReconnectedType)
		alice.labelEvent("draw re-sent", wire.EventDraw)

		alice.kyuushu(secs(5), "kyuushu chosen")
		alice.labelEvent("round end", wire.EventRoundEnd)

		alice.resync(secs(6.5), "advance resync asked", "")
		alice.labelSession("advance snapshot", gameReconnectedType)

		alice.confirmRound(secs(7.5), "confirmed")
		alice.labelEvent("next round", wire.EventRoundStarted)
		return g.transcripts(player)
	})
}

func gameEndReconnect(ctx context.Context, e env) ([]transcript, error) {
	var s staging
	staged := kyuushuWall(&s)

	setup := alone("seat-game-end-reconnect", staged).from(south1())
	return e.play(ctx, &s, setup, func(g *seatedGame) ([]transcript, error) {
		alice := g.client(player)
		joinAndConfirm(g, player)
		g.waitUntil(secs(4))
		alice.labelEvent("first draw", wire.EventDraw)

		alice.kyuushu(secs(5), "kyuushu chosen")
		alice.labelEvent("kyuushu round end", wire.EventRoundEnd)

		alice.confirmRound(secs(6), "confirmed")
		alice.labelEvent("second deal", wire.EventRoundStarted)

		alice.dropUnseen(secs(7.5))
		alice.reconnect(secs(8.5))
		alice.labelSession("reconnected", gameReconnectedType)

		g.waitUntil(secs(6000))
		alice.labelEvent("last round end", wire.EventRoundEnd)
		alice.labelEvent("game end", wire.EventGameEnd)
		return g.transcripts(player)
	})
}

func seatLeft(ctx context.Context, e env) ([]transcript, error) {
	var s staging
	aliceDraw := s.id(0, "6z")
	staged := stagedWall{
		hands: [tile.SeatCount][]tile.TileID{
			s.ids(2, "258m258p258s1234z"),
			s.ids(0, "147m147p147s1234z"),
			s.ids(3, "369m369p369s1234z"),
			s.ids(1, "258m369p147s1234z"),
		},
		draws: []stagedDraw{s.draw(0, s.id(0, "5z")), s.draw(1, aliceDraw)},
	}

	return e.play(ctx, &s, withRobber("seat-left", staged), func(g *seatedGame) ([]transcript, error) {
		alice, bob := g.client(player), g.client(robber)
		joinAndConfirm(g, player, robber)
		g.waitUntil(secs(4))
		alice.labelEvent("first draw", wire.EventDraw)

		bob.dropSeen(secs(4.5))
		alice.labelSession("player left", seatControlType)

		alice.dropUnseen(secs(4.5))
		alice.reconnect(secs(5.5))
		alice.labelSession("reconnected", gameReconnectedType)

		bob.reconnect(secs(5.5))
		bob.labelSession("reconnected", gameReconnectedType)
		alice.labelSession("player back", seatControlType)

		alice.discard(secs(5.75), "discarded", aliceDraw)
		return g.transcripts(player, robber)
	})
}
