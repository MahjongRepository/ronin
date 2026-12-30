package session

import (
	"slices"
	"time"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
	"github.com/MahjongRepository/ronin/backend/game/internal/store"
)

type GameState struct {
	Engine  engine.Game
	Replay  []byte
	Awaited []tile.Seat
	Banks   []time.Duration
}

func (m *Manager) Rebuild(saved store.SavedGame) error {
	_, err := m.rebuild(saved)
	return err
}

func (m *Manager) StateOf(gameID string) GameState {
	m.mu.Lock()
	g := m.games[gameID].game
	m.mu.Unlock()

	var state GameState
	g.postAndWait(func() {
		state = GameState{Engine: g.engine, Replay: slices.Clone(g.replay.Content()), Awaited: slices.Clone(g.wait.seats)}
		for _, p := range g.participants {
			state.Banks = append(state.Banks, p.timer.bank)
		}
	})

	return state
}
