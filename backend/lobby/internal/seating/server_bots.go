package seating

import (
	"context"
	"slices"

	"github.com/MahjongRepository/ronin/backend/lobby/internal/gameserver"
	"github.com/MahjongRepository/ronin/backend/lobby/internal/socket"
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
		s.log.Warn("server-run bot levels lookup failed, starting with standby bots only", "error", err)
		return
	}

	s.mu.Lock()
	defer s.unlock()

	s.setServerBotsLocked(games.BotLevels)
}

type pickedBots struct {
	server  []BotLevel
	standby []*socket.Conn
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
