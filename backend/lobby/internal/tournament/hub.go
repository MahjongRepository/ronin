package tournament

import (
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"slices"
	"strings"
	"time"

	"github.com/coder/websocket"

	"github.com/MahjongRepository/ronin/backend/lobby/internal/account"
	"github.com/MahjongRepository/ronin/backend/lobby/internal/gameserver"
	"github.com/MahjongRepository/ronin/backend/lobby/internal/seating"
	"github.com/MahjongRepository/ronin/backend/lobby/internal/socket"
)

const (
	historyMaxAge     = 24 * time.Hour
	historyMaxEntries = 1000
)

type chatMessage struct {
	Type       string  `json:"type"`
	PlayerName string  `json:"player_name"`
	Text       string  `json:"text"`
	Time       float64 `json:"time"`
}

type historyMessage struct {
	Type     string        `json:"type"`
	Messages []chatMessage `json:"messages"`
}

type tournamentSettings struct {
	Table seating.TableSettings `json:"table"`
}

type joinedMessage struct {
	Type     string             `json:"type"`
	Players  []string           `json:"players"`
	Games    []currentGame      `json:"games"`
	Settings tournamentSettings `json:"settings"`
}

type settingsChangedMessage struct {
	Type     string             `json:"type"`
	Settings tournamentSettings `json:"settings"`
}

type presenceMessage struct {
	Type    string   `json:"type"`
	Players []string `json:"players"`
	Count   int      `json:"count"`
}

type currentGame struct {
	GameID    string   `json:"game_id"`
	GameType  string   `json:"game_type"`
	Players   []string `json:"players"`
	StartedAt float64  `json:"started_at"`

	ObserveDelaySeconds int `json:"observe_delay_seconds"`
}

func publicResult(standings []standing) []resultEntry {
	entries := make([]resultEntry, len(standings))
	for i, s := range standings {
		entries[i] = s.resultEntry
	}

	return entries
}

func (t *Tournaments) pageSocket(w http.ResponseWriter, r *http.Request, p *account.Principal) {
	tournamentID := r.PathValue("tournament_id")
	t.sockets.Serve(w, r, p, func(c *socket.Conn) {
		playing, joined := t.join(r.Context(), c, tournamentID)
		if !joined {
			return
		}

		if playing {
			t.handBackLiveGame(r.Context(), c, tournamentID)
		}

		t.servePageRequests(r.Context(), c, tournamentID)
		t.leave(c, tournamentID)
	})
}

func (t *Tournaments) findOpen(ctx context.Context, c *socket.Conn, tournamentID string, ownerOnly bool) (*tournament, string) {
	found, err := findTournament(ctx, t.db, tournamentID)
	switch {
	case err != nil:
		t.log.Error("read the tournament of a socket", "tournament_id", tournamentID, "error", err)
		return nil, internalError
	case found == nil, ownerOnly && found.OwnerUserID != c.Principal.UserID:
		return nil, tournamentNotFound
	case found.FinishedAt != nil:
		return nil, tournamentFinished
	}

	return found, ""
}

func (t *Tournaments) refuseSocket(c *socket.Conn, tournamentID, reason string) {
	t.log.Info("tournament socket refused", "tournament_id", tournamentID, "username", c.Principal.Username, "reason", reason)
	refuse(c, reason)
}

// join puts c online on the page and answers whether its user plays a watched game of the tournament, read in
// the same step as the registration so a game announced after it finds c among the player's current sockets.
func (t *Tournaments) join(ctx context.Context, c *socket.Conn, tournamentID string) (bool, bool) {
	found, refusal := t.findOpen(ctx, c, tournamentID, false)
	if refusal != "" {
		t.refuseSocket(c, tournamentID, refusal)
		return false, false
	}

	t.mu.Lock()
	online := t.online[tournamentID]
	if i := slices.IndexFunc(online, func(o *socket.Conn) bool { return o.Principal.UserID == c.Principal.UserID }); i >= 0 {
		refuse(online[i], socket.ReplacedByNewConnection)
		online[i] = c
	} else {
		t.online[tournamentID] = append(online, c)
	}

	c.SendJSON(historyMessage{Type: "history", Messages: t.historyLocked(tournamentID)})
	c.SendJSON(joinedMessage{
		Type: "joined", Players: t.onlineNamesLocked(tournamentID), Games: t.currentGamesLocked(tournamentID),
		Settings: tournamentSettings{Table: found.Table},
	})
	t.publishLocked(tournamentID, t.presenceLocked(tournamentID), c)
	playing := t.playsWatchedGameLocked(tournamentID, c.Principal.Username)
	t.mu.Unlock()

	t.log.Info("player online in tournament", "tournament_id", tournamentID, "username", c.Principal.Username)
	return playing, true
}

func (t *Tournaments) currentGamesLocked(tournamentID string) []currentGame {
	current := []currentGame{}
	for _, g := range t.tracked {
		if g.TournamentID == tournamentID {
			current = append(current, currentGame{
				GameID: g.GameID, GameType: gameType, Players: g.Players, StartedAt: g.CreatedAt,
				ObserveDelaySeconds: g.Table.ObserveDelaySeconds(),
			})
		}
	}

	slices.SortFunc(current, func(a, b currentGame) int {
		return cmp.Or(cmp.Compare(a.StartedAt, b.StartedAt), cmp.Compare(a.GameID, b.GameID))
	})
	return current
}

func (t *Tournaments) playsWatchedGameLocked(tournamentID, username string) bool {
	for _, g := range t.tracked {
		if g.TournamentID == tournamentID && slices.ContainsFunc(g.Players, func(p string) bool { return strings.EqualFold(p, username) }) {
			return true
		}
	}

	return false
}

// handBackLiveGame sends c the seat its user holds when that seat's game is the tournament's, taking c off the
// page; a failed lookup closes c to be retried, so a bot that missed its game's start never waits for good.
func (t *Tournaments) handBackLiveGame(ctx context.Context, c *socket.Conn, tournamentID string) {
	seat, err := t.gameServer.SeatOf(ctx, c.Principal.UserID)
	if errors.Is(err, gameserver.ErrNotFound) {
		return
	}

	if err != nil {
		t.log.Warn("live game lookup failed, closing the tournament page to retry",
			"tournament_id", tournamentID, "username", c.Principal.Username, "error", err)
		t.mu.Lock()
		if t.takeOffPageLocked(c, tournamentID) {
			c.Close(websocket.StatusTryAgainLater, "")
		}

		t.mu.Unlock()
		return
	}

	t.mu.Lock()
	handBack := t.tracked[seat.GameID].TournamentID == tournamentID && t.takeOffPageLocked(c, tournamentID)
	t.mu.Unlock()

	if handBack {
		t.seating.HandOffSeat(c, seat)
		t.log.Info("tournament game handed back", "tournament_id", tournamentID, "game_id", seat.GameID,
			"username", c.Principal.Username)
	}
}

// takeOffPageLocked removes c from the page's players and reports whether it was still on it, which only one
// caller sees.
func (t *Tournaments) takeOffPageLocked(c *socket.Conn, tournamentID string) bool {
	if !t.disconnectLocked(tournamentID, c) {
		return false
	}

	t.publishLocked(tournamentID, t.presenceLocked(tournamentID), nil)
	return true
}

type pageRequest struct {
	Type  string               `json:"type"`
	Text  *string              `json:"text"`
	Table *seating.TableChange `json:"table"`
}

func (req pageRequest) isValid() bool {
	switch req.Type {
	case "chat":
		return req.Text != nil && socket.IsChatText(*req.Text)
	case "change_settings":
		return req.Table != nil && req.Table.IsApplicable()
	default:
		return false
	}
}

func (t *Tournaments) servePageRequests(ctx context.Context, c *socket.Conn, tournamentID string) {
	limit := socket.NewRateLimit()
	for {
		data, err := c.Receive()
		if errors.Is(err, socket.ErrGone) {
			return
		}

		if !limit.Allow(time.Now()) {
			c.SendJSON(errorMessage{Type: "error", Message: socket.RateLimited})
			continue
		}

		if problem := socket.FrameProblem(data, err); problem != "" {
			c.SendJSON(errorMessage{Type: "error", Message: problem})
			continue
		}

		var req pageRequest
		if json.Unmarshal(data, &req) != nil || !req.isValid() {
			c.SendJSON(errorMessage{Type: "error", Message: socket.InvalidMessage})
			continue
		}

		switch req.Type {
		case "chat":
			t.chat(c, tournamentID, *req.Text)
		case "change_settings":
			t.changeSettings(ctx, c, tournamentID, *req.Table)
		}
	}
}

func (t *Tournaments) changeSettings(ctx context.Context, c *socket.Conn, tournamentID string, change seating.TableChange) {
	table, err := changeTable(ctx, t.db, tournamentID, c.Principal.UserID, change)
	switch {
	case err != nil:
		t.log.Error("change a tournament's settings", "tournament_id", tournamentID, "error", err)
		c.SendJSON(errorMessage{Type: "error", Message: internalError})
		return
	case table == nil:
		c.SendJSON(errorMessage{Type: "error", Message: notOwner})
		return
	}

	t.log.Info("tournament settings changed", "tournament_id", tournamentID, "owner", c.Principal.Username, "table", *table)

	t.mu.Lock()
	defer t.mu.Unlock()

	t.sendToPlayersLocked(tournamentID, settingsChangedMessage{
		Type: "settings_changed", Settings: tournamentSettings{Table: *table},
	}, nil)
}

func (t *Tournaments) chat(c *socket.Conn, tournamentID, text string) {
	t.mu.Lock()
	defer t.mu.Unlock()

	message := t.recordLocked(tournamentID, chatMessage{Type: "chat", PlayerName: c.Principal.Username, Text: text})
	t.sendToPlayersLocked(tournamentID, message, nil)
}

func (t *Tournaments) leave(c *socket.Conn, tournamentID string) {
	t.mu.Lock()
	wasOnline := t.disconnectLocked(tournamentID, c)
	if wasOnline {
		t.publishLocked(tournamentID, t.presenceLocked(tournamentID), nil)
	}
	t.mu.Unlock()

	if wasOnline {
		t.log.Info("player offline in tournament", "tournament_id", tournamentID, "username", c.Principal.Username,
			"close_code", int(c.EndStatus()))
	}
}

func (t *Tournaments) eventsSocket(w http.ResponseWriter, r *http.Request, p *account.Principal) {
	tournamentID := r.PathValue("tournament_id")
	t.sockets.Serve(w, r, p, func(c *socket.Conn) {
		if _, refusal := t.findOpen(r.Context(), c, tournamentID, true); refusal != "" {
			t.refuseSocket(c, tournamentID, refusal)
			return
		}

		t.subscribe(c, tournamentID)
		for {
			if _, err := c.Receive(); errors.Is(err, socket.ErrGone) {
				break
			}
		}

		t.unsubscribe(c, tournamentID)
	})
}

func (t *Tournaments) subscribe(c *socket.Conn, tournamentID string) {
	t.mu.Lock()
	defer t.mu.Unlock()

	subscribers := t.subscribers[tournamentID]
	if subscribers == nil {
		subscribers = map[*socket.Conn]struct{}{}
		t.subscribers[tournamentID] = subscribers
	}

	subscribers[c] = struct{}{}
	c.SendJSON(t.presenceLocked(tournamentID))
}

func (t *Tournaments) unsubscribe(c *socket.Conn, tournamentID string) {
	t.mu.Lock()
	defer t.mu.Unlock()

	delete(t.subscribers[tournamentID], c)
	if len(t.subscribers[tournamentID]) == 0 {
		delete(t.subscribers, tournamentID)
	}
}

func (t *Tournaments) disconnectLocked(tournamentID string, c *socket.Conn) bool {
	online := t.online[tournamentID]
	i := slices.Index(online, c)
	if i < 0 {
		return false
	}

	online = slices.Delete(online, i, i+1)
	if len(online) == 0 {
		delete(t.online, tournamentID)
	} else {
		t.online[tournamentID] = online
	}

	return true
}

func (t *Tournaments) onlineNamesLocked(tournamentID string) []string {
	names := []string{}
	for _, c := range t.online[tournamentID] {
		names = append(names, c.Principal.Username)
	}

	return names
}

func (t *Tournaments) findOnlineLocked(tournamentID, username string) *socket.Conn {
	for _, c := range t.online[tournamentID] {
		if strings.EqualFold(c.Principal.Username, username) {
			return c
		}
	}

	return nil
}

func (t *Tournaments) presenceLocked(tournamentID string) presenceMessage {
	names := t.onlineNamesLocked(tournamentID)
	return presenceMessage{Type: "presence", Players: names, Count: len(names)}
}

func (t *Tournaments) publishLocked(tournamentID string, event any, except *socket.Conn) {
	t.sendToPlayersLocked(tournamentID, event, except)
	t.sendToSubscribersLocked(tournamentID, event)
}

func (t *Tournaments) sendToSubscribersLocked(tournamentID string, event any) {
	data, err := json.Marshal(event)
	if err != nil {
		t.log.Error("encode a tournament event", "tournament_id", tournamentID, "error", err)
		return
	}

	for c := range t.subscribers[tournamentID] {
		c.Send(data)
	}
}

func (t *Tournaments) sendToPlayersLocked(tournamentID string, message any, except *socket.Conn) {
	data, err := json.Marshal(message)
	if err != nil {
		t.log.Error("encode a tournament message", "tournament_id", tournamentID, "error", err)
		return
	}

	for _, c := range t.online[tournamentID] {
		if c != except {
			c.Send(data)
		}
	}
}

func (t *Tournaments) recordLocked(tournamentID string, message chatMessage) chatMessage {
	now := time.Now()
	cutoff := epochSeconds(now.Add(-historyMaxAge))
	for id, entries := range t.history {
		if entries[len(entries)-1].Time < cutoff {
			delete(t.history, id)
		}
	}

	message.Time = epochSeconds(now)
	t.history[tournamentID] = append(t.history[tournamentID], message)
	entries := t.history[tournamentID]
	start := max(0, len(entries)-historyMaxEntries)
	for start < len(entries) && entries[start].Time < cutoff {
		start++
	}

	t.history[tournamentID] = entries[start:]
	return message
}

func (t *Tournaments) historyLocked(tournamentID string) []chatMessage {
	cutoff := epochSeconds(time.Now().Add(-historyMaxAge))
	kept := []chatMessage{}
	for _, m := range t.history[tournamentID] {
		if m.Time >= cutoff {
			kept = append(kept, m)
		}
	}

	return kept
}

func (t *Tournaments) closeTournament(tournamentID, reason string) {
	t.mu.Lock()
	defer t.mu.Unlock()

	for _, c := range t.online[tournamentID] {
		refuse(c, reason)
	}

	for c := range t.subscribers[tournamentID] {
		refuse(c, reason)
	}

	delete(t.history, tournamentID)
	delete(t.online, tournamentID)
	delete(t.subscribers, tournamentID)
}
