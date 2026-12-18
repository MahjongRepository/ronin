package score

import (
	"testing"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine/internal/meld"
)

func TestCountHand_ShouldCountRedFivesInConcealedTilesWinTileAndMelds(t *testing.T) {
	melds := []meld.Meld{
		newMeld(t, meld.Chi, "406s"),
		newMeld(t, meld.Pon, "111z"),
		newMeld(t, meld.Pon, "999m"),
	}

	counts, err := countHand(Hand{Concealed: mustTiles(t, "05m11p"), WinTile: mustTile(t, "0p"), Melds: melds})
	if err != nil {
		t.Fatalf("countHand error = %v", err)
	}

	if counts.akaDora != 3 {
		t.Errorf("countHand akaDora = %d, want 3", counts.akaDora)
	}
}
