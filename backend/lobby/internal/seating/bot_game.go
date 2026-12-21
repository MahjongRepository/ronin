package seating

import (
	"context"
	"encoding/json"
	"net/http"
	"time"

	"github.com/MahjongRepository/ronin/backend/lobby/internal/account"
	"github.com/MahjongRepository/ronin/backend/lobby/internal/gameserver"
	"github.com/MahjongRepository/ronin/backend/lobby/internal/socket"
	"github.com/MahjongRepository/ronin/backend/lobby/internal/web"
)

const startTimeoutWithinShutdownDrain = 10 * time.Second

type botGame struct {
	mode  gameserver.Mode
	picks botPicks
	table *tableSettings
}

type botGameRequest struct {
	Mode      gameserver.Mode  `json:"mode"`
	Level     *BotLevel        `json:"level"`
	Table     *tableChange     `json:"table"`
	Bots      map[BotLevel]int `json:"bots"`
	Tsumogiri *int             `json:"tsumogiri"`
}

func parseBotGameRequest(raw []byte) (botGame, bool) {
	var req botGameRequest
	if json.Unmarshal(raw, &req) != nil {
		return botGame{}, false
	}

	opponents := req.Mode.SeatCount() - 1
	if req.Level != nil {
		isMixed := req.Table != nil || req.Bots != nil || req.Tsumogiri != nil
		picks := botPicks{Bots: map[BotLevel]int{*req.Level: opponents}}
		return botGame{mode: req.Mode, picks: picks}, !isMixed && picks.fills(opponents)
	}

	if req.Table == nil || !req.Table.isComplete() || !req.Table.isValid() || req.Bots == nil || req.Tsumogiri == nil {
		return botGame{}, false
	}

	picks := botPicks{Bots: req.Bots, Tsumogiri: *req.Tsumogiri}
	table := req.Table.mergedOnto(standardTable)
	return botGame{mode: req.Mode, picks: picks, table: &table}, picks.fills(opponents)
}

func (s *Seating) createBotGame(w http.ResponseWriter, r *http.Request, p *account.Principal) {
	raw, ok := web.ReadBody(w, r)
	if !ok {
		return
	}

	game, ok := parseBotGameRequest(raw)
	if !ok {
		web.NoStoreJSON(w, http.StatusBadRequest, web.ErrorAnswer{Error: "invalid_body"})
		return
	}

	if !web.ValidCSRF(r, "") {
		s.site.RejectCSRF(w, r)
		return
	}

	if s.refuseInMaintenance(w, r) {
		return
	}

	ctx, cancel := context.WithTimeout(context.WithoutCancel(r.Context()), startTimeoutWithinShutdownDrain)
	defer cancel()

	handoff, refusal := s.startBotGame(ctx, p, game)
	if refusal != "" {
		s.log.Info("bot game refused", "username", p.Username, "mode", game.mode, "bots", game.picks.Bots,
			"tsumogiri", game.picks.Tsumogiri, "reason", refusal)
		web.NoStoreJSON(w, botGameRefusalStatus(refusal), web.ErrorAnswer{Error: refusal})
		return
	}

	web.NoStoreJSON(w, http.StatusCreated, handoff)
}

func (s *Seating) startBotGame(
	ctx context.Context, p *account.Principal, game botGame,
) (gameserver.Handoff, string) {
	var bots []*socket.Conn
	refusal := s.admit(ctx, p.UserID, func() string {
		if conflict := s.roomConflictLocked(p.UserID, ""); conflict != "" {
			return conflict
		}

		bots = s.claimBotsLocked(game.mode, game.picks.Bots)
		if len(bots) < game.picks.botCount() {
			return botsUnavailable
		}

		s.claimed[p.UserID] = struct{}{}
		s.releaseHeldSeatLocked(p.UserID)
		return ""
	})
	if refusal == alreadyInGame {
		if live, ok := s.liveHandoff(ctx, p); ok {
			return live, ""
		}
	}

	if refusal != "" {
		return gameserver.Handoff{}, refusal
	}

	defer s.releaseClaimed(p.UserID)
	defer s.ReleaseBots(bots)

	players := []*account.Principal{p}
	for _, bot := range bots {
		players = append(players, bot.Principal)
	}

	_, handoffs, err := s.createGame(ctx, players, StartOptions{Mode: game.mode, NumAIPlayers: game.picks.Tsumogiri, table: game.table})
	if err != nil {
		return gameserver.Handoff{}, startFailureReason(err)
	}

	for i, bot := range bots {
		handOff(bot, handoffs[i+1])
	}

	return handoffs[0], ""
}

func (s *Seating) releaseClaimed(userID string) {
	s.mu.Lock()
	defer s.unlock()

	delete(s.claimed, userID)
}

func botGameRefusalStatus(refusal string) int {
	switch refusal {
	case gameServerFull, gameServerUnavailable:
		return http.StatusServiceUnavailable
	case gameServerError:
		return http.StatusBadGateway
	case internalError:
		return http.StatusInternalServerError
	default:
		return http.StatusConflict
	}
}
