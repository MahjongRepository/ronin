package session

import (
	"slices"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
)

type GameState struct {
	Engine  engine.Game
	Replay  []byte
	Awaited []tile.Seat
}

func (m *Manager) StateOf(gameID string) GameState {
	m.mu.Lock()
	g := m.games[gameID].game
	m.mu.Unlock()

	var state GameState
	g.postAndWait(func() {
		state = GameState{Engine: g.engine, Replay: slices.Clone(g.replay.Content()), Awaited: slices.Clone(g.wait.seats)}
	})

	return state
}
