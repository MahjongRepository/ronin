package seating

import (
	"context"
	"encoding/json"
	"errors"
	"math"
	"net/http"
	"slices"
	"time"

	"github.com/MahjongRepository/ronin/backend/internal/ranks"
	"github.com/MahjongRepository/ronin/backend/lobby/internal/account"
	"github.com/MahjongRepository/ronin/backend/lobby/internal/gameserver"
	"github.com/MahjongRepository/ronin/backend/lobby/internal/socket"
)

const (
	defaultRankedWait = 5 * time.Minute

	alreadyInQueue         = "already_in_queue"
	browserSessionRequired = "browser_session_required"
	guestAccount           = "guest_account"
	unknownGameType        = "unknown_game_type"
)

type rankedQueue struct {
	mode     gameserver.Mode
	length   gameserver.GameLength
	waiters  []*socket.Conn
	deadline time.Time
	timer    *time.Timer
}

func newRankedQueues() map[string]*rankedQueue {
	queues := map[string]*rankedQueue{}
	for _, mode := range gameserver.Modes {
		for _, length := range gameserver.GameLengths {
			queues[mode.GameType(length)] = &rankedQueue{mode: mode, length: length}
		}
	}

	return queues
}

func (q *rankedQueue) gameType() string {
	return q.mode.GameType(q.length)
}

type rankedQueueMessage struct {
	Type          string   `json:"type"`
	GameType      string   `json:"game_type"`
	Players       []string `json:"players"`
	Seats         int      `json:"seats"`
	SecondsLeft   int      `json:"seconds_left"`
	BotsAvailable bool     `json:"bots_available"`
}

type rankedWaitingMessage struct {
	Type    string         `json:"type"`
	Waiting map[string]int `json:"waiting"`
}

func (s *Seating) rankedSocket(w http.ResponseWriter, r *http.Request, p *account.Principal) {
	q := s.rankedQueues[r.PathValue("game_type")]
	s.sockets.Serve(w, r, p, func(c *socket.Conn) {
		switch {
		case q == nil:
			refuse(c, unknownGameType)
			return
		case p.IsBot || p.ByAPIKey:
			refuse(c, browserSessionRequired)
			return
		case p.IsGuest:
			refuse(c, guestAccount)
			return
		}

		if s.joinRankedQueue(r.Context(), c, q) {
			s.serveRankedRequests(c, q)
			s.leaveRankedQueue(c, q)
		}
	})
}

func (s *Seating) joinRankedQueue(ctx context.Context, c *socket.Conn, q *rankedQueue) bool {
	s.learnServerBots(ctx)
	maintenance := s.maintenanceRefusal(ctx)

	var seatedRoomID string
	userID := c.Principal.UserID
	refusal := s.admit(ctx, userID, func() string {
		if s.sockets.IsLeftBehind(c) {
			return socket.ReplacedByNewConnection
		}

		if maintenance != "" {
			return maintenance
		}

		conflict := s.roomConflictLocked(userID, "")
		if conflict == alreadyInRoom {
			seatedRoomID = s.userRoomLocked(userID).id
		}

		if conflict != "" && conflict != alreadyInQueue {
			return conflict
		}

		s.sockets.TakePlace(userID, c.PageID)
		s.releaseHeldSeatLocked(userID)
		s.queueLocked(q, c)
		return ""
	})
	if refusal == alreadyInGame && s.sockets.IsLeftBehind(c) {
		refusal = socket.ReplacedByNewConnection
	}

	switch {
	case refusal == "":
		return true
	case refusal == alreadyInGame && s.handBackLiveGame(ctx, c):
		return false
	}

	s.log.Info("ranked join refused", "game_type", q.gameType(), "username", c.Principal.Username, "reason", refusal)
	refuseJoin(c, refusal, seatedRoomID)
	return false
}

func (s *Seating) queueLocked(q *rankedQueue, c *socket.Conn) {
	if queued, older := s.rankedPlaceLocked(c.Principal.UserID); older != nil {
		refuse(older, socket.ReplacedByNewConnection)
		if queued == q {
			q.waiters[slices.Index(q.waiters, older)] = c
			s.broadcastQueueLocked(q)
			return
		}

		s.unqueueLocked(queued, older)
	}

	if len(q.waiters) == 0 {
		q.deadline = time.Now().Add(s.cfg.RankedWait)
		q.timer = time.AfterFunc(s.cfg.RankedWait, func() { s.startRankedIfDue(q) })
		wake(s.pollGames)
	}

	q.waiters = append(q.waiters, c)
	s.logAfterUnlock(s.log.Info, "player waits for a ranked game", "game_type", q.gameType(), "username", c.Principal.Username)
	s.announceRankedWaitingLocked()
	s.broadcastQueueLocked(q)
	s.startRankedIfDueLocked(q)
}

func (s *Seating) unqueueLocked(q *rankedQueue, c *socket.Conn) {
	q.waiters = slices.DeleteFunc(q.waiters, func(waiter *socket.Conn) bool { return waiter == c })
	if len(q.waiters) == 0 {
		q.timer.Stop()
	}

	s.logAfterUnlock(s.log.Info, "player stopped waiting for a ranked game", "game_type", q.gameType(), "username", c.Principal.Username)
	s.announceRankedWaitingLocked()
	s.broadcastQueueLocked(q)
}

func (s *Seating) leaveRankedQueue(c *socket.Conn, q *rankedQueue) {
	s.mu.Lock()
	defer s.unlock()

	if slices.Contains(q.waiters, c) {
		s.unqueueLocked(q, c)
	}
}

func (s *Seating) rankedPlaceLocked(userID string) (*rankedQueue, *socket.Conn) {
	for _, q := range s.rankedQueues {
		for _, c := range q.waiters {
			if c.Principal.UserID == userID {
				return q, c
			}
		}
	}

	return nil, nil
}

func (s *Seating) hasRankedBotsLocked() bool {
	return slices.Contains(s.serverBots, BotEasy) && slices.Contains(s.serverBots, BotMedium)
}

func (s *Seating) broadcastQueueLocked(q *rankedQueue) {
	message := rankedQueueMessage{
		Type: "ranked_queue", GameType: q.gameType(), Players: socket.Usernames(q.waiters), Seats: q.mode.SeatCount(),
		SecondsLeft:   max(0, int(math.Ceil(time.Until(q.deadline).Seconds()))),
		BotsAvailable: s.hasRankedBotsLocked(),
	}
	for _, c := range q.waiters {
		c.SendJSON(message)
	}
}

func (s *Seating) rankedWaitingLocked() rankedWaitingMessage {
	waiting := map[string]int{}
	for gameType, q := range s.rankedQueues {
		waiting[gameType] = len(q.waiters)
	}

	return rankedWaitingMessage{Type: "ranked_waiting", Waiting: waiting}
}

func (s *Seating) announceRankedWaitingLocked() {
	message := s.rankedWaitingLocked()
	for c := range s.feedWatchers {
		c.SendJSON(message)
	}
}

func (s *Seating) rankedBotsChangedLocked() {
	for _, q := range s.rankedQueues {
		s.broadcastQueueLocked(q)
		s.startRankedIfDueLocked(q)
	}
}

func (s *Seating) serveRankedRequests(c *socket.Conn, q *rankedQueue) {
	bucket := socket.NewRateLimit()
	for {
		data, err := c.Receive()
		if errors.Is(err, socket.ErrGone) {
			return
		}

		if !bucket.Allow(time.Now()) {
			sendError(c, socket.RateLimited)
			continue
		}

		if problem := rankedRequestProblem(data, err); problem != "" {
			sendError(c, problem)
			continue
		}

		s.startRankedWithBots(c, q)
	}
}

func rankedRequestProblem(data []byte, receiveErr error) string {
	if problem := socket.FrameProblem(data, receiveErr); problem != "" {
		return problem
	}

	var req struct {
		Type string `json:"type"`
	}
	if json.Unmarshal(data, &req) != nil || req.Type != "start_with_bots" {
		return socket.InvalidMessage
	}

	return ""
}

func (s *Seating) startRankedWithBots(c *socket.Conn, q *rankedQueue) {
	s.mu.Lock()
	defer s.unlock()

	if slices.Contains(q.waiters, c) && s.hasRankedBotsLocked() {
		s.logAfterUnlock(s.log.Info, "player starts a ranked game with bots", "game_type", q.gameType(), "username", c.Principal.Username)
		s.startRankedLocked(q)
	}
}

func (s *Seating) startRankedIfDue(q *rankedQueue) {
	s.mu.Lock()
	defer s.unlock()

	s.startRankedIfDueLocked(q)
}

func (s *Seating) startRankedIfDueLocked(q *rankedQueue) {
	isFull := len(q.waiters) == q.mode.SeatCount()
	isExpired := len(q.waiters) > 0 && !time.Now().Before(q.deadline)
	if isFull || (isExpired && s.hasRankedBotsLocked()) {
		s.startRankedLocked(q)
	}
}

func (s *Seating) startRankedLocked(q *rankedQueue) {
	players := q.waiters
	q.waiters = nil
	q.timer.Stop()
	for _, c := range players {
		s.claimed[c.Principal.UserID] = struct{}{}
	}

	s.announceRankedWaitingLocked()
	s.rankedStarts.Go(func() { s.startRanked(q, players) })
}

func (s *Seating) startRanked(q *rankedQueue, players []*socket.Conn) {
	ctx, cancel := context.WithTimeout(context.Background(), startTimeoutWithinShutdownDrain)
	defer cancel()

	refusal := s.createRankedGame(ctx, q, players)
	for _, c := range players {
		s.releaseClaimed(c.Principal.UserID)
	}

	if refusal == "" {
		return
	}

	s.log.Info("ranked start failed", "game_type", q.gameType(), "players", socket.Usernames(players), "reason", refusal)
	for _, c := range players {
		refuse(c, refusal)
	}
}

func (s *Seating) createRankedGame(ctx context.Context, q *rankedQueue, players []*socket.Conn) string {
	if refusal := s.maintenanceRefusal(ctx); refusal != "" {
		return refusal
	}

	userIDs := make([]string, len(players))
	for i, c := range players {
		userIDs[i] = c.Principal.UserID
	}

	seats := q.mode.SeatCount()
	lowest, err := account.LowestRank(ctx, s.db, userIDs, seats)
	if err != nil {
		s.log.Error("read the ranks of a ranked game's players", "error", err)
		return internalError
	}

	mix := ranks.MixFor(lowest, seats-len(players))
	table := standardTable
	table.Length = q.length
	_, err = s.StartGame(ctx, players, StartOptions{
		Mode: q.mode, Ranked: true, Table: &table,
		Bots: slices.Concat(slices.Repeat([]BotLevel{BotMedium}, mix.Medium), slices.Repeat([]BotLevel{BotEasy}, mix.Easy)),
	})
	if err != nil {
		return startFailureReason(err)
	}

	return ""
}

func (s *Seating) WaitForRankedStarts() {
	s.rankedStarts.Wait()
}
