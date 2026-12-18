package seating

import (
	"errors"
	"math/rand/v2"
	"net/http"
	"slices"

	"github.com/MahjongRepository/ronin/backend/game_v2/internal/lobby/account"
	"github.com/MahjongRepository/ronin/backend/game_v2/internal/lobby/socket"
)

type BotLevel string

const (
	BotMedium BotLevel = "medium"
	BotHard   BotLevel = "hard"
)

const (
	botAccountRequired = "bot_account_required"
	botLevelInvalid    = "bot_level_invalid"
)

type idleBot struct {
	conn  *socket.Conn
	level BotLevel
}

func (s *Seating) standby(w http.ResponseWriter, r *http.Request, p *account.Principal) {
	level := BotLevel(r.URL.Query().Get("level"))
	s.sockets.Serve(w, r, p, func(c *socket.Conn) {
		switch {
		case !p.IsBot:
			refuse(c, botAccountRequired)
			return
		case level != BotMedium && level != BotHard:
			refuse(c, botLevelInvalid)
			return
		}

		if s.standBy(r, c, level) {
			discardUntilGone(c)
		}

		s.leaveStandby(c)
	})
}

func (s *Seating) standBy(r *http.Request, c *socket.Conn, level BotLevel) bool {
	var displaced *socket.Conn
	refusal := s.admit(r.Context(), c.Principal.UserID, func() string {
		if _, claimed := s.claimed[c.Principal.UserID]; claimed {
			return matchStarting
		}

		displaced = s.addIdleLocked(c, level)
		return ""
	})
	switch {
	case refusal == alreadyInGame && s.handBackLiveGame(r.Context(), c):
		return false
	case refusal != "":
		s.log.Info("standby refused", "username", c.Principal.Username, "reason", refusal)
		refuse(c, refusal)
		return false
	}

	c.SendJSON(map[string]string{"type": "standby_joined"})
	if displaced != nil {
		refuse(displaced, replacedByNewConnection)
		s.log.Info("standby entry taken over by a new connection", "username", c.Principal.Username)
		return true
	}

	s.log.Info("bot standing by", "username", c.Principal.Username, "bot_level", level)
	return true
}

func discardUntilGone(c *socket.Conn) {
	for {
		_, err := c.Receive()
		if errors.Is(err, socket.ErrGone) {
			return
		}
	}
}

func (s *Seating) addIdleLocked(c *socket.Conn, level BotLevel) (displaced *socket.Conn) {
	for i, bot := range s.idle {
		if bot.conn.Principal.UserID == c.Principal.UserID {
			s.idle[i] = idleBot{conn: c, level: level}
			return bot.conn
		}
	}

	s.idle = append(s.idle, idleBot{conn: c, level: level})
	return nil
}

func (s *Seating) leaveStandby(c *socket.Conn) {
	s.mu.Lock()
	defer s.mu.Unlock()

	for i, bot := range s.idle {
		if bot.conn == c {
			s.idle = slices.Delete(s.idle, i, i+1)
			s.log.Info("bot left standby", "username", c.Principal.Username)
			return
		}
	}
}

// ClaimBots takes counts[level] idle bots of each level at random and holds them in flight until
// ReleaseBots; it takes none and answers nil when any level is short.
func (s *Seating) ClaimBots(counts map[BotLevel]int) []*socket.Conn {
	s.mu.Lock()
	defer s.mu.Unlock()

	var claimed []*socket.Conn
	for level, count := range counts {
		var candidates []*socket.Conn
		for _, bot := range s.idle {
			if bot.level == level {
				candidates = append(candidates, bot.conn)
			}
		}

		if count > len(candidates) {
			return nil
		}

		rand.Shuffle(len(candidates), func(i, j int) { candidates[i], candidates[j] = candidates[j], candidates[i] })
		claimed = append(claimed, candidates[:count]...)
	}

	for _, bot := range claimed {
		s.claimed[bot.Principal.UserID] = struct{}{}
	}

	s.idle = slices.DeleteFunc(s.idle, func(bot idleBot) bool { return slices.Contains(claimed, bot.conn) })
	return claimed
}

// ReleaseBots closes the claimed bots' standby sockets, a no-op after their game_starting, and clears
// them from flight once their start settled.
func (s *Seating) ReleaseBots(bots []*socket.Conn) {
	for _, bot := range bots {
		bot.Close(statusNormal, "")
	}

	s.mu.Lock()
	defer s.mu.Unlock()

	for _, bot := range bots {
		delete(s.claimed, bot.Principal.UserID)
	}
}
