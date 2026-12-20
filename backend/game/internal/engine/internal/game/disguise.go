package game

import (
	"slices"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
)

func (g Game) Disguised(seat tile.Seat, action play.Action, pick func(n int) int) play.Action {
	hand := g.round.Hand(seat)
	if kind, isKan := action.Kan(); isKan {
		named, _ := action.Tile()
		if kind != play.KanClosed {
			return action
		}

		return play.KanAction(kind, pickedLookalike(hand, named, nil, pick, g.settings().AkaDora))
	}

	if action.Kind() == play.ActionNuki {
		return g.pickedNuki(seat, action, pick)
	}

	held, takesTwo := action.Held()
	if !takesTwo || held[0] == held[1] || !slices.Contains(hand, held[0]) || !slices.Contains(hand, held[1]) {
		return action
	}

	first := pickedLookalike(hand, held[0], nil, pick, g.settings().AkaDora)
	second := pickedLookalike(hand, held[1], []tile.TileID{first}, pick, g.settings().AkaDora)
	if action.Kind() == play.ActionPon {
		return play.PonAction([2]tile.TileID{first, second})
	}

	return play.ChiAction([2]tile.TileID{first, second})
}

func (g Game) pickedNuki(seat tile.Seat, named play.Action, pick func(n int) int) play.Action {
	legal := slices.DeleteFunc(g.LegalActions(seat), func(a play.Action) bool { return a.Kind() != play.ActionNuki })
	if !slices.Contains(legal, named) {
		return named
	}

	return legal[pick(len(legal))]
}

func pickedLookalike(
	hand []tile.TileID, named tile.TileID, taken []tile.TileID, pick func(n int) int, aka tile.AkaDora,
) tile.TileID {
	var lookalikes []tile.TileID
	for held := range tile.HeldCopies(hand, named.Kind()) {
		if held.Tile(aka) == named.Tile(aka) && !slices.Contains(taken, held) {
			lookalikes = append(lookalikes, held)
		}
	}

	if len(lookalikes) == 0 {
		return named
	}

	return lookalikes[pick(len(lookalikes))]
}
