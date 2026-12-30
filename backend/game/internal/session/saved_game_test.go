package session

import (
	"encoding/json"
	"testing"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
)

func TestSavedAction_WhenEncodedAndDecoded_ShouldBeTheSameAction(t *testing.T) {
	low, _ := tile.NewTileID(7)
	high, _ := tile.NewTileID(tile.TileIDCount - 1)
	actions := map[string]play.Action{
		"discard":    play.DiscardAction(high),
		"riichi":     play.RiichiAction(high),
		"tsumo":      play.TsumoAction(),
		"ron":        play.RonAction(),
		"kyuushu":    play.KyuushuAction(),
		"pass":       play.PassAction(),
		"pon":        play.PonAction([2]tile.TileID{low, high}),
		"chi":        play.ChiAction([2]tile.TileID{high, low}),
		"closed kan": play.KanAction(play.KanClosed, high),
		"added kan":  play.KanAction(play.KanAdded, high),
		"open kan":   play.KanAction(play.KanOpen, high),
		"nuki":       play.NukiAction(high),
	}
	for name, action := range actions {
		t.Run(name, func(t *testing.T) {
			encoded, err := json.Marshal(savedActionOf(action))
			if err != nil {
				t.Fatalf("Marshal error = %v", err)
			}

			var saved savedAction
			err = json.Unmarshal(encoded, &saved)
			if err != nil {
				t.Fatalf("Unmarshal %s error = %v", encoded, err)
			}

			got, err := saved.action()
			if err != nil || got != action {
				t.Errorf("%s decodes to %v, %v, want %v", encoded, got, err, action)
			}
		})
	}
}
