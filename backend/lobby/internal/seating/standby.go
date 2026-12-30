package seating

import (
	"errors"
	"maps"
	"math/rand/v2"
	"net/http"
	"net/url"
	"slices"

	"github.com/MahjongRepository/ronin/backend/internal/character"
	"github.com/MahjongRepository/ronin/backend/lobby/internal/account"
	"github.com/MahjongRepository/ronin/backend/lobby/internal/gameserver"
	"github.com/MahjongRepository/ronin/backend/lobby/internal/socket"
)

type BotLevel = gameserver.BotLevel

const (
	BotEasy   BotLevel = "easy"
	BotMedium BotLevel = "medium"
	BotHard   BotLevel = "hard"
)

var botLevels = [...]BotLevel{BotEasy, BotMedium, BotHard}

func isBotLevel(level BotLevel) bool {
	return slices.Contains(botLevels[:], level)
}

const (
	botAccountRequired = "bot_account_required"
	botLevelInvalid    = "bot_level_invalid"
	botModeInvalid     = "bot_mode_invalid"
)

type idleBot struct {
	conn  *socket.Conn
	mode  gameserver.Mode
	level BotLevel
}

type standbyJoined struct {
	Type string          `json:"type"`
	Mode gameserver.Mode `json:"mode,omitzero"`
}

func (s *Seating) standby(w http.ResponseWriter, r *http.Request, p *account.Principal) {
	query := r.URL.Query()
	level := BotLevel(query.Get("level"))
	mode, modeKnown := standbyMode(query)
	s.sockets.Serve(w, r, p, func(c *socket.Conn) {
		switch {
		case !p.IsBot:
			refuse(c, botAccountRequired)
			return
		case !isBotLevel(level):
			refuse(c, botLevelInvalid)
			return
		case !modeKnown:
			refuse(c, botModeInvalid)
			return
		}

		if s.standBy(r, idleBot{conn: c, mode: mode, level: level}) {
			discardUntilGone(c)
		}

		s.leaveStandby(c)
	})
}

func standbyMode(query url.Values) (gameserver.Mode, bool) {
	if !query.Has("mode") {
		return gameserver.FourPlayer, true
	}

	var mode gameserver.Mode
	err := mode.UnmarshalText([]byte(query.Get("mode")))
	return mode, err == nil
}

func (s *Seating) standBy(r *http.Request, bot idleBot) bool {
	c := bot.conn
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

		before := slices.Clone(s.idle)
		displaced = s.addIdleLocked(bot)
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

	err := account.SaveBotLevel(r.Context(), s.db, userID, string(bot.level))
	if err != nil {
		s.log.Error("save a bot's level, its games count by its last saved one", "username", c.Principal.Username, "error", err)
	}

	c.SendJSON(standbyJoined{Type: "standby_joined", Mode: bot.mode})
	if displaced != nil {
		refuse(displaced, socket.ReplacedByNewConnection)
		s.log.Info("standby entry taken over by a new connection", "username", c.Principal.Username)
		return true
	}

	s.log.Info("bot standing by", "username", c.Principal.Username, "bot_level", bot.level, "mode", bot.mode)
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

func (s *Seating) addIdleLocked(joining idleBot) (displaced *socket.Conn) {
	for i, bot := range s.idle {
		if bot.conn.Principal.UserID == joining.conn.Principal.UserID {
			s.idle[i] = joining
			return bot.conn
		}
	}

	s.idle = append(s.idle, joining)
	return nil
}

func (s *Seating) leaveStandby(c *socket.Conn) {
	s.mu.Lock()
	defer s.unlock()

	for i, bot := range s.idle {
		if bot.conn == c {
			before := slices.Clone(s.idle)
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

func (s *Seating) idleCountsLocked(mode gameserver.Mode) map[BotLevel]int {
	return countIdle(s.idle, mode)
}

func countIdle(idle []idleBot, mode gameserver.Mode) map[BotLevel]int {
	counts := map[BotLevel]int{}
	for _, level := range botLevels {
		counts[level] = 0
	}

	for _, bot := range idle {
		if bot.mode == mode {
			counts[bot.level]++
		}
	}

	return counts
}

type botsAvailable struct {
	Type       string           `json:"type"`
	Counts     map[BotLevel]int `json:"bots_available"`
	ServerBots []BotLevel       `json:"server_bots"`
}

func (s *Seating) broadcastBotsLocked(r *room) {
	s.broadcastLocked(r, botsAvailable{
		Type: "bots_available", Counts: s.idleCountsLocked(r.mode), ServerBots: s.serverBots,
	}, nil)
}

func (s *Seating) announceBotCountsLocked(before []idleBot) {
	for _, r := range s.rooms {
		if !maps.Equal(countIdle(before, r.mode), s.idleCountsLocked(r.mode)) {
			s.broadcastBotsLocked(r)
		}
	}
}

// ClaimBots takes counts[level] idle bots of the mode at each level at random and holds them in flight until
// ReleaseBots; it takes none and answers nil when any level is short.
func (s *Seating) ClaimBots(mode gameserver.Mode, counts map[BotLevel]int) []*socket.Conn {
	s.mu.Lock()
	defer s.unlock()

	return connsOf(s.claimBotsLocked(mode, counts))
}

func connsOf(bots []idleBot) []*socket.Conn {
	conns := make([]*socket.Conn, len(bots))
	for i, bot := range bots {
		conns[i] = bot.conn
	}

	return conns
}

func (s *Seating) claimBotsLocked(mode gameserver.Mode, counts map[BotLevel]int) []idleBot {
	var claimed []idleBot
	for level, count := range counts {
		var candidates []idleBot
		for _, bot := range s.idle {
			if bot.mode == mode && bot.level == level {
				candidates = append(candidates, bot)
			}
		}

		if count > len(candidates) {
			return nil
		}

		rand.Shuffle(len(candidates), func(i, j int) { candidates[i], candidates[j] = candidates[j], candidates[i] })
		claimed = append(claimed, candidates[:count]...)
	}

	for _, bot := range claimed {
		s.claimed[bot.conn.Principal.UserID] = struct{}{}
	}

	before := slices.Clone(s.idle)
	defer s.announceBotCountsLocked(before)
	s.idle = slices.DeleteFunc(s.idle, func(bot idleBot) bool { return slices.Contains(claimed, bot) })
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

func randomCharacter() int {
	characters := character.All()
	return int(characters[rand.IntN(len(characters))].ID)
}
