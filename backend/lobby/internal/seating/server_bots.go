package seating

import (
	"context"
	"slices"

	"github.com/MahjongRepository/ronin/backend/lobby/internal/gameserver"
)

func (s *Seating) setServerBotsLocked(levels []BotLevel) {
	s.serverBotsKnown = true
	if slices.Equal(s.serverBots, levels) {
		return
	}

	s.serverBots = levels
	s.logAfterUnlock(s.log.Info, "server-run bot levels changed", "levels", levels)
	for _, r := range s.rooms {
		s.broadcastBotsLocked(r)
	}
}

func (s *Seating) areServerBotsKnown() bool {
	s.mu.Lock()
	defer s.unlock()

	return s.serverBotsKnown
}

func (s *Seating) forgetServerBots() {
	s.mu.Lock()
	defer s.unlock()

	s.serverBotsKnown = false
}

func (s *Seating) learnServerBots(ctx context.Context) {
	if s.areServerBotsKnown() {
		return
	}

	games, err := s.gameServer.PlayingGames(ctx)
	if err != nil {
		s.log.Warn("server-run bot levels lookup failed, keeping the last known levels", "error", err)
		return
	}

	s.mu.Lock()
	defer s.unlock()

	s.setServerBotsLocked(games.BotLevels)
}

// RunsServerBots reports whether the game server runs bots of the level itself, asking it afresh before a no.
func (s *Seating) RunsServerBots(ctx context.Context, level BotLevel) bool {
	if s.hasServerBots(level) {
		return true
	}

	s.forgetServerBots()
	s.learnServerBots(ctx)
	return s.hasServerBots(level)
}

func (s *Seating) hasServerBots(level BotLevel) bool {
	s.mu.Lock()
	defer s.unlock()

	return slices.Contains(s.serverBots, level)
}

type pickedBots struct {
	server  []BotLevel
	standby []idleBot
}

func (s *Seating) claimPicksLocked(mode gameserver.Mode, picks botPicks) (pickedBots, bool) {
	var server []BotLevel
	fromStandby := botPicks{}
	for _, level := range botLevels {
		if count := picks[level]; slices.Contains(s.serverBots, level) {
			server = append(server, slices.Repeat([]BotLevel{level}, count)...)
		} else {
			fromStandby[level] = count
		}
	}

	standby := s.claimBotsLocked(mode, fromStandby)
	if len(standby) < fromStandby.botCount() {
		return pickedBots{}, false
	}

	return pickedBots{server: server, standby: standby}, true
}
