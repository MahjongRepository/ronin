package session

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"slices"
	"time"

	"github.com/MahjongRepository/ronin/backend/game/internal/bots"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
)

type agentRequest struct {
	deadline delayed
	askedAt  time.Time
	cancel   context.CancelFunc
}

type agentAnswer struct {
	token    uint64
	seat     tile.Seat
	action   play.Action
	err      error
	panicked error
}

func (r *agentRequest) inFlight() bool {
	return r.deadline.armed
}

func (r *agentRequest) take(token uint64) bool {
	if !r.awaits(token) {
		return false
	}

	r.invalidate()
	return true
}

func (r *agentRequest) awaits(token uint64) bool {
	return r.inFlight() && token == r.deadline.token
}

func (r *agentRequest) invalidate() {
	if r.inFlight() {
		r.deadline.cancel()
		r.cancel()
	}
}

var (
	errAgentDeadline = errors.New("the AI agent gave no answer within the base turn time")
	errAgentIllegal  = errors.New("the AI agent answered an action its decision does not offer")
)

// playAIPlayers asks every AI seat the game awaits. Each answer reaches the engine at its own time,
// and the engine alone settles which of several calls wins.
func (g *game) playAIPlayers() {
	if g.lifecycle != lifecyclePlaying || g.hold.held() {
		return
	}

	for _, seat := range g.wait.seats {
		if g.asksAISeat(seat) && !g.asked[seat.Index()].inFlight() {
			g.askAgent(seat)
		}
	}
}

func (g *game) dropRequests() {
	for i := range g.asked {
		g.asked[i].invalidate()
	}
}

func (g *game) isBotSeat(seat tile.Seat) bool {
	return g.botFeeds[seat.Index()] != nil
}

func (g *game) asksAISeat(seat tile.Seat) bool {
	return g.isAISeat(seat) && !g.engine.Outranked(seat)
}

func (g *game) askAgent(seat tile.Seat) {
	view := g.engine.View(seat)
	ctx, cancel := context.WithCancel(context.Background())
	asked := &g.asked[seat.Index()]
	asked.askedAt, asked.cancel = g.clock.Now(), cancel
	asked.deadline.arm(g.clock, g.timing.BaseTurn, func(token uint64) {
		g.post(func() {
			g.guard("AI player failed", func() error {
				return g.agentAnswered(agentAnswer{token: token, seat: seat, err: errAgentDeadline})
			})
		})
	})

	token := asked.deadline.token

	agent := g.agentFor(seat, view.Decision.Value)
	g.m.inFlight.Add(1)
	g.m.wg.Go(func() {
		defer g.m.inFlight.Done()
		answer := agentAnswer{token: token, seat: seat}
		answer.panicked = protect(func() error {
			answer.action, answer.err = agent.Decide(ctx, view)
			return nil
		})

		g.post(func() {
			g.guard("AI player failed", func() error { return g.agentDecided(view, answer) })
		})
	})
}

// agentDecided plays the answer once its seat's pace allows. An agent that failed takes the time of the
// move played for it.
func (g *game) agentDecided(view play.SeatView, answer agentAnswer) error {
	asked := &g.asked[answer.seat.Index()]
	if answer.panicked != nil || !asked.awaits(answer.token) {
		return g.agentAnswered(answer)
	}

	due := asked.askedAt.Add(g.delayOf(view, answer))
	left := due.Sub(g.clock.Now())
	if left <= 0 {
		return g.agentAnswered(answer)
	}

	asked.deadline.arm(g.clock, left, func(token uint64) {
		g.post(func() {
			g.guard("AI player failed", func() error {
				answer.token = token
				return g.agentAnswered(answer)
			})
		})
	})

	return nil
}

// delayOf returns how long the move of an AI seat takes: a human-like time for a bot that thinks, a
// flat one on turns alone for tsumogiri, a bot's or a stand-in's.
func (g *game) delayOf(view play.SeatView, answer agentAnswer) time.Duration {
	if g.m.cfg.MoveDelay == nil || !g.isThinkingBot(answer.seat) {
		if g.wait.kind == waitTurn {
			return g.timing.AITurnDelay
		}

		return 0
	}

	decision, action := view.Decision.Value, answer.action
	if answer.err != nil {
		action = unansweredAction(decision, nil)
	}

	return g.m.cfg.MoveDelay(movePaceOf(view.Record, decision, action), g.timing.BaseTurn)
}

func (g *game) isThinkingBot(seat tile.Seat) bool {
	return g.isBotSeat(seat) && g.botFeeds[seat.Index()].Level() != bots.Tsumogiri
}

func (g *game) agentFor(seat tile.Seat, decision play.Decision) Agent {
	if g.isBotSeat(seat) {
		return botAgent{bots: g.bots, question: g.botFeeds[seat.Index()].Question(decision)}
	}

	return standInAgent{fallback: g.m.cfg.Agent}
}

type botAgent struct {
	bots     Bots
	question bots.Question
}

func (a botAgent) Decide(ctx context.Context, view play.SeatView) (play.Action, error) {
	index, err := a.bots.Decide(ctx, a.question)
	if err != nil {
		return play.Action{}, err
	}

	legal := view.Decision.Value.Legal
	if index < 0 || index >= len(legal) {
		return play.Action{}, fmt.Errorf("%w: number %d of %d", errAgentIllegal, index, len(legal))
	}

	return legal[index], nil
}

func (g *game) feedBots(events []play.Emitted) {
	for _, feed := range g.botFeeds {
		if feed != nil {
			feed.Follow(events)
		}
	}
}

func (g *game) releaseBots() {
	if len(g.botLevels) > 0 {
		g.bots.Release(g.id)
	}
}

// standInAgent plays for a participant who is away: it declares an offered win, tsumo or ron,
// and leaves every other decision to the fallback.
type standInAgent struct {
	fallback Agent
}

func (a standInAgent) Decide(ctx context.Context, view play.SeatView) (play.Action, error) {
	if win := offeredWin(view.Decision.Value); win.OK {
		return win.Value, nil
	}

	return a.fallback.Decide(ctx, view)
}

func offeredWin(decision play.Decision) play.Option[play.Action] {
	for _, win := range [...]play.Action{play.TsumoAction(), play.RonAction()} {
		if slices.Contains(decision.Legal, win) {
			return play.Some(win)
		}
	}

	return play.Option[play.Action]{}
}

func unansweredAction(decision play.Decision, pick func(n int) int) play.Action {
	if win := offeredWin(decision); win.OK {
		return win.Value
	}

	return disguisedDefault(decision, pick)
}

func (g *game) agentAnswered(answer agentAnswer) error {
	if !g.asked[answer.seat.Index()].take(answer.token) || !g.wait.awaits(answer.seat) || !g.isAISeat(answer.seat) {
		return nil
	}

	if answer.panicked != nil {
		return fmt.Errorf("the AI agent panicked: %w", answer.panicked)
	}

	seat := answer.seat
	failure := answer.err
	var refused play.Option[play.Refusal]
	if failure == nil {
		action := answer.action
		if pick := g.m.cfg.Pick; pick != nil && g.isBotSeat(seat) {
			action = g.engine.Disguised(seat, action, pick)
		}

		next, events, refusal := g.engine.Act(seat, action)
		if !refusal.OK {
			g.queueAct(seat, action)
			g.engine = next
			return g.followAIPlayer(seat, action, events)
		}

		refused = refusal
		failure = fmt.Errorf("%w: %s", errAgentIllegal, actionName(answer.action))
	}

	decision, ok := g.engine.Decision(seat)
	if !ok {
		return errNoDecision
	}

	if refused.OK && slices.Contains(decision.Legal, answer.action) {
		return fmt.Errorf("the engine refused an offered AI answer %s: %s: %s",
			actionName(answer.action), refused.Value.Kind, refused.Value.Code)
	}

	fallback := unansweredAction(decision, g.m.cfg.Pick)
	g.log.Warn(logAgentFallback, "ai_seat", seat.Index(), "action", actionName(fallback), "error", failure)
	events, err := g.requireAct(seat, fallback)
	if err != nil {
		return err
	}

	return g.followAIPlayer(seat, fallback, events)
}

func (g *game) followAIPlayer(seat tile.Seat, action play.Action, events []play.Emitted) error {
	if g.log.Enabled(context.Background(), slog.LevelDebug) {
		g.log.Debug("AI player action", "ai_seat", seat.Index(), "action", actionName(action))
	}

	if p := g.atSeat(seat); p != nil {
		p.unattended.count(action)
	}

	g.planBotSticker(seat, action)
	return g.followEngine(events, play.Some(seat))
}
