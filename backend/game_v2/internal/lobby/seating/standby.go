package seating

import (
	"errors"
	"maps"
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
	var seatedRoomID string
	userID := c.Principal.UserID
	refusal := s.admit(r.Context(), userID, func() string {
		if seated := s.userRoomLocked(userID); seated != nil {
			if held, _ := s.heldSeatLocked(userID); held == nil {
				seatedRoomID = seated.id
				return alreadyInRoom
			}
		}

		if _, claimed := s.claimed[userID]; claimed {
			return matchStarting
		}

		before := s.idleCountsLocked()
		displaced = s.addIdleLocked(c, level)
		s.releaseHeldSeatLocked(userID)
		s.announceBotCountsLocked(before)
		return ""
	})
	switch {
	case refusal == alreadyInGame && s.handBackLiveGame(r.Context(), c):
		return false
	case refusal != "":
		s.log.Info("standby refused", "username", c.Principal.Username, "reason", refusal)
		refuseJoin(c, refusal, seatedRoomID)
		return false
	}

	c.SendJSON(map[string]string{"type": "standby_joined"})
	if displaced != nil {
		refuse(displaced, socket.ReplacedByNewConnection)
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
	defer s.unlock()

	for i, bot := range s.idle {
		if bot.conn == c {
			before := s.idleCountsLocked()
			s.idle = slices.Delete(s.idle, i, i+1)
			s.announceBotCountsLocked(before)
			s.logAfterUnlock(s.log.Info, "bot left standby", "username", c.Principal.Username)
			return
		}
	}
}

func (s *Seating) isStandingByLocked(userID string) bool {
	return slices.ContainsFunc(s.idle, func(bot idleBot) bool { return bot.conn.Principal.UserID == userID })
}

func (s *Seating) idleCountsLocked() map[BotLevel]int {
	counts := map[BotLevel]int{BotMedium: 0, BotHard: 0}
	for _, bot := range s.idle {
		counts[bot.level]++
	}

	return counts
}

type botsAvailable struct {
	Type   string           `json:"type"`
	Counts map[BotLevel]int `json:"bots_available"`
}

func (s *Seating) announceBotCountsLocked(before map[BotLevel]int) {
	after := s.idleCountsLocked()
	if maps.Equal(before, after) {
		return
	}

	for _, r := range s.rooms {
		s.broadcastLocked(r, botsAvailable{Type: "bots_available", Counts: after}, nil)
	}
}

// ClaimBots takes counts[level] idle bots of each level at random and holds them in flight until
// ReleaseBots; it takes none and answers nil when any level is short.
func (s *Seating) ClaimBots(counts map[BotLevel]int) []*socket.Conn {
	s.mu.Lock()
	defer s.unlock()

	return s.claimBotsLocked(counts)
}

func (s *Seating) claimBotsLocked(counts map[BotLevel]int) []*socket.Conn {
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

	before := s.idleCountsLocked()
	defer s.announceBotCountsLocked(before)
	s.idle = slices.DeleteFunc(s.idle, func(bot idleBot) bool { return slices.Contains(claimed, bot.conn) })
	return claimed
}

// ReleaseBots clears the claimed bots from flight once their start settled, then closes their standby
// sockets, a no-op after their game_starting.
func (s *Seating) ReleaseBots(bots []*socket.Conn) {
	s.mu.Lock()
	for _, bot := range bots {
		delete(s.claimed, bot.Principal.UserID)
	}
	s.unlock()

	for _, bot := range bots {
		bot.Close(statusNormal, "")
	}
}
