package main

import (
	"context"
	"slices"
	"time"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
	"github.com/MahjongRepository/ronin/backend/game/internal/wire"
)

const nukiDiscardHold = 1500 * time.Millisecond

func sanmaSeatScenarios() []scenario {
	return []scenario{
		{"nuki_turn", nukiTurn},
		{"riichi_nuki", riichiNuki},
		{"nuki_held_reconnect", nukiHeldReconnect},
		{"nuki_prompt_reconnect", nukiPromptReconnect},
		{"nuki_robbed", nukiRobbedLive},
		{"open_kan_nuki", openKanNukiLive},
		{"ai_north_discard", aiNorthDiscard},
	}
}

func sanmaJunk(s *staging, copyIndex int) []tile.TileID {
	return s.ids(copyIndex, "19m13579p2468s23z")
}

func besideSanmaJunk(s *staging, alice []tile.TileID) [tile.MaxSeats][]tile.TileID {
	return [tile.MaxSeats][]tile.TileID{alice, sanmaJunk(s, 1), sanmaJunk(s, 2)}
}

func nukiTurn(ctx context.Context, e env) ([]transcript, error) {
	var s staging
	heldNorth, drawnNorth, junk := s.id(0, "4z"), s.id(1, "4z"), s.id(0, "7z")
	staged := stagedWall{
		hands: besideSanmaJunk(&s, slices.Concat(s.ids(0, "19m2468p1357s35z"), []tile.TileID{heldNorth})),
		draws: []stagedDraw{
			s.draw(0, drawnNorth), s.draw(1, s.id(0, "1z")), s.draw(2, s.id(1, "1z")), s.draw(0, s.id(0, "6z")),
		},
		rinshan: []tile.TileID{s.id(0, "9p"), junk},
	}

	return e.play(ctx, &s, alone("seat-nuki-turn", staged).inSanma(), func(g *seatedGame) ([]transcript, error) {
		alice := g.client(player)
		joinAndConfirm(g, player)
		alice.labelEvent("game started", wire.EventGameStarted)
		alice.labelEvent("dealt", wire.EventRoundStarted)
		alice.labelEvent("nuki offer", wire.EventDraw)

		alice.nuki(secs(4), "nuki chosen", heldNorth)
		alice.labelEvent("nuki", wire.EventNuki)
		alice.labelEvent("replacement draw", wire.EventDraw)

		alice.nuki(secs(5), "second nuki chosen", drawnNorth)
		alice.labelEvent("second nuki", wire.EventNuki)
		alice.labelEvent("second replacement draw", wire.EventDraw)

		alice.discard(secs(6), "discarded", junk)
		alice.labelEvent("next turn", wire.EventDraw)
		return g.transcripts(player)
	})
}

func riichiNuki(ctx context.Context, e env) ([]transcript, error) {
	var s staging
	declaration, north, replacement := s.id(0, "1z"), s.id(0, "4z"), s.id(0, "9p")
	staged := stagedWall{
		hands: besideSanmaJunk(&s, s.ids(0, "234678p234678s5z")),
		draws: []stagedDraw{
			s.draw(0, declaration), s.draw(1, s.id(1, "1z")), s.draw(2, s.id(2, "1z")), s.draw(0, north),
			s.draw(1, s.id(0, "6z")), s.draw(2, s.id(0, "7z")), s.draw(0, s.id(0, "9s")),
		},
		rinshan: []tile.TileID{replacement},
	}

	return e.play(ctx, &s, alone("seat-riichi-nuki", staged).inSanma(), func(g *seatedGame) ([]transcript, error) {
		alice := g.client(player)
		joinAndConfirm(g, player)
		alice.labelEvent("riichi offer", wire.EventDraw)

		alice.riichi(secs(4), "riichi chosen", declaration)
		alice.labelEvent("riichi accepted", wire.EventRiichiDeclared)
		alice.labelEvent("nuki offer", wire.EventDraw)

		alice.nuki(secs(5), "nuki chosen", north)
		alice.labelEvent("nuki", wire.EventNuki)
		alice.labelEvent("replacement draw", wire.EventDraw)

		alice.discard(secs(6), "discarded", replacement)
		alice.labelEvent("next turn", wire.EventDraw)
		return g.transcripts(player)
	})
}

func nukiHeldReconnect(ctx context.Context, e env) ([]transcript, error) {
	var s staging
	north, replacement := s.id(0, "4z"), s.id(0, "9p")
	staged := stagedWall{
		hands:   besideSanmaJunk(&s, slices.Concat(s.ids(0, "19m2468p1357s35z"), []tile.TileID{north})),
		draws:   []stagedDraw{s.draw(0, s.id(0, "6z")), s.draw(1, s.id(0, "1z"))},
		rinshan: []tile.TileID{replacement},
	}

	setup := alone("seat-nuki-held-reconnect", staged).inSanma().holding(nukiDiscardHold)
	return e.play(ctx, &s, setup, func(g *seatedGame) ([]transcript, error) {
		alice := g.client(player)
		joinAndConfirm(g, player)
		alice.labelEvent("nuki offer", wire.EventDraw)

		alice.nuki(secs(4), "nuki chosen", north)
		alice.labelEvent("nuki", wire.EventNuki)

		alice.dropUnseen(secs(4.25))
		alice.reconnect(secs(5.25))
		alice.labelSession("reconnected", gameReconnectedType)

		g.waitUntil(secs(5.75))
		alice.labelEvent("replacement draw", wire.EventDraw)

		alice.discard(secs(6.5), "discarded", replacement)
		return g.transcripts(player)
	})
}

func northRobberWall(s *staging, north tile.TileID) stagedWall {
	return stagedWall{
		hands: [tile.MaxSeats][]tile.TileID{
			slices.Concat(s.ids(1, "19m2468p1357s23z"), []tile.TileID{north}),
			sanmaJunk(s, 2),
			s.ids(0, "234678p234s4555z"),
		},
		draws:   []stagedDraw{s.draw(0, s.id(0, "6z")), s.draw(1, s.id(0, "1z")), s.draw(2, s.id(0, "7z"))},
		rinshan: []tile.TileID{s.id(0, "9p")},
	}
}

func nukiPromptReconnect(ctx context.Context, e env) ([]transcript, error) {
	var s staging
	north := s.id(1, "4z")
	staged := northRobberWall(&s, north)

	setup := withRobber("seat-nuki-prompt-reconnect", staged).inSanma()
	return e.play(ctx, &s, setup, func(g *seatedGame) ([]transcript, error) {
		alice, bob := g.client(player), g.client(robber)
		joinAndConfirm(g, player, robber)

		alice.nuki(secs(4), "nuki chosen", north)
		bob.labelEvent("nuki", wire.EventNuki)
		bob.labelEvent("ron prompt", wire.EventCallPrompt)

		bob.dropUnseen(secs(4.25))
		bob.reconnect(secs(5.25))
		bob.labelSession("reconnected", gameReconnectedType)
		bob.labelEvent("prompt re-sent", wire.EventCallPrompt)

		bob.pass(secs(6))
		bob.labelEvent("furiten", wire.EventFuriten)
		bob.labelEvent("replacement draw", wire.EventDrawNotice)

		alice.discard(secs(7), "discarded", s.id(0, "9p"))
		bob.labelEvent("own draw", wire.EventDraw)
		return g.transcripts(robber)
	})
}

func nukiRobbedLive(ctx context.Context, e env) ([]transcript, error) {
	var s staging
	north := s.id(1, "4z")
	east2 := stagedWall{
		hands:  [tile.MaxSeats][]tile.TileID{sanmaJunk(&s, 0), sanmaJunk(&s, 1), sanmaJunk(&s, 2)},
		draws:  []stagedDraw{s.draw(1, s.id(0, "6z")), s.draw(2, s.id(0, "7z"))},
		dealer: s.seat(1),
	}

	setup := withRobber("seat-nuki-robbed", northRobberWall(&s, north), east2).inSanma()
	return e.play(ctx, &s, setup, func(g *seatedGame) ([]transcript, error) {
		alice, bob := g.client(player), g.client(robber)
		joinAndConfirm(g, player, robber)

		alice.nuki(secs(4), "nuki chosen", north)
		alice.labelEvent("nuki", wire.EventNuki)
		bob.labelEvent("nuki", wire.EventNuki)
		bob.labelEvent("ron prompt", wire.EventCallPrompt)

		bob.ron(secs(5), "ron chosen")
		alice.labelEvent("round end", wire.EventRoundEnd)
		bob.labelEvent("round end", wire.EventRoundEnd)

		alice.confirmRound(secs(6), "confirmed")
		bob.confirmRound(secs(7), "confirmed")
		alice.labelEvent("next round", wire.EventRoundStarted)
		bob.labelEvent("next round", wire.EventRoundStarted)
		return g.transcripts(player, robber)
	})
}

func openKanNukiLive(ctx context.Context, e env) ([]transcript, error) {
	var s staging
	junk, called, north, replacement := s.id(0, "6z"), s.id(3, "5z"), s.id(0, "4z"), s.id(0, "9p")
	staged := stagedWall{
		hands:   besideSanmaJunk(&s, slices.Concat(s.ids(0, "1m2468p1357s555z"), []tile.TileID{north})),
		draws:   []stagedDraw{s.draw(0, junk), s.draw(1, called), s.draw(1, s.id(0, "7z"))},
		rinshan: []tile.TileID{s.id(0, "9s"), replacement},
	}

	return e.play(ctx, &s, alone("seat-open-kan-nuki", staged).inSanma(), func(g *seatedGame) ([]transcript, error) {
		alice := g.client(player)
		joinAndConfirm(g, player)

		alice.discard(secs(4), "discarded", junk)
		alice.labelEvent("kan prompt", wire.EventCallPrompt)

		alice.kan(secs(5), called, kanOpen)
		alice.labelEvent("kan", wire.EventMeld)
		alice.labelEvent("nuki offer", wire.EventDraw)

		alice.nuki(secs(6), "nuki chosen", north)
		alice.labelEvent("nuki", wire.EventNuki)
		alice.labelEvent("kan dora", wire.EventDoraRevealed)
		alice.labelEvent("replacement draw", wire.EventDraw)

		alice.discard(secs(7), "replacement discarded", replacement)
		return g.transcripts(player)
	})
}

func aiNorthDiscard(ctx context.Context, e env) ([]transcript, error) {
	var s staging
	junk := s.id(0, "6z")
	staged := stagedWall{
		hands: besideSanmaJunk(&s, s.ids(0, "19m24689p1357s35z")),
		draws: []stagedDraw{
			s.draw(0, junk), s.draw(1, s.id(0, "4z")), s.draw(2, s.id(0, "1z")), s.draw(0, s.id(0, "7z")),
		},
	}

	return e.play(ctx, &s, alone("seat-ai-north-discard", staged).inSanma(), func(g *seatedGame) ([]transcript, error) {
		alice := g.client(player)
		joinAndConfirm(g, player)

		alice.discard(secs(4), "discarded", junk)
		alice.labelEvent("next turn", wire.EventDraw)
		return g.transcripts(player)
	})
}
