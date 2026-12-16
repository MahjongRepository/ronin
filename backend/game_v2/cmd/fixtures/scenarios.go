package main

import (
	"context"
	"fmt"
	"log/slog"
	"time"

	"github.com/MahjongRepository/ronin/backend/game_v2/engine/play"
	"github.com/MahjongRepository/ronin/backend/game_v2/engine/tile"
)

const (
	player           = "Alice"
	robber           = "Bob"
	anchorCharlie    = "Charlie"
	startConfirmedAt = 3 * time.Second
)

type scenario struct {
	name  string
	build func(context.Context, env) ([]transcript, error)
}

func seatScenarios() []scenario {
	return []scenario{
		{"call_prompt", callPrompt},
		{"chi_prompt", chiPrompt},
		{"red_five_pon", redFivePon},
		{"ron_call", ronCall},
		{"added_kan", addedKan},
		{"full_turn", fullTurn},
		{"kan_choice", kanChoice},
		{"own_turn", ownTurn},
		{"riichi_kan", riichiKan},
		{"bank_reconnect", bankReconnect},
		{"reconnect", reconnect},
		{"riichi_reconnect", riichiReconnect},
		{"chankan_robbed", chankanRobbed},
		{"chankan_passed", chankanPassed},
		{"double_ron", doubleRon},
		{"final_round", finalRound},
		{"game_end_reconnect", gameEndReconnect},
		{"resync_before_deal", resyncBeforeDeal},
		{"resync", resync},
		{"seat_left", seatLeft},
		{"first_turn_win", firstTurnWin},
		{"anchor", anchor},
	}
}

func generateSeatTranscripts(ctx context.Context, logger *slog.Logger) (map[string][]byte, error) {
	generated := map[string][]byte{}
	for _, sc := range seatScenarios() {
		transcripts, err := sc.build(ctx, env{logger: logger})
		if err != nil {
			return nil, err
		}

		for _, t := range transcripts {
			if t.scenario != sc.name {
				return nil, fmt.Errorf("scenario %s wrote a transcript named %s", sc.name, t.scenario)
			}

			text, textErr := t.text()
			if textErr != nil {
				return nil, textErr
			}

			generated[t.fileName()] = []byte(text)
		}
	}

	return generated, nil
}

func joinAndConfirm(g *seatedGame, names ...string) {
	for _, name := range names {
		g.client(name).join()
	}

	for _, name := range names {
		g.client(name).confirmRound(startConfirmedAt, "start confirmed")
	}
}

func south1() play.StartPosition {
	return play.StartPosition{Scores: [tile.SeatCount]int{32000, 24000, 23000, 21000}, Wind: tile.South}
}
