package session

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"slices"

	"github.com/MahjongRepository/ronin/backend/game/internal/bots"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
)

type agentRequest struct {
	deadline delayed
	seat     tile.Seat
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

func (g *game) playAIPlayers() {
	if g.lifecycle != lifecyclePlaying || g.hold.held() || g.aiTurn.armed || g.asked.inFlight() {
		return
	}

	index := slices.IndexFunc(g.wait.seats, g.asksAISeat)
	if index < 0 {
		return
	}

	seat := g.wait.seats[index]
	if g.wait.kind == waitTurn && g.timing.AITurnDelay > 0 && !g.isBotSeat(seat) {
		g.aiTurn.arm(g.clock, g.timing.AITurnDelay, func(token uint64) {
			g.post(func() {
				g.guard("AI turn failed", func() error { return g.aiTurnDue(token) })
			})
		})

		return
	}

	g.askAgent(seat)
}

func (g *game) isBotSeat(seat tile.Seat) bool {
	return g.botFeeds[seat.Index()] != nil
}

func (g *game) asksAISeat(seat tile.Seat) bool {
	return g.isAISeat(seat) && !g.engine.Outranked(seat)
}

func (g *game) aiTurnDue(token uint64) error {
	if !g.aiTurn.claim(token) {
		return nil
	}

	seat := g.wait.seats[0]
	if !g.isAISeat(seat) {
		return errNotAISeat
	}

	g.askAgent(seat)
	return nil
}

func (g *game) askAgent(seat tile.Seat) {
	view := g.engine.View(seat)
	ctx, cancel := context.WithCancel(context.Background())
	g.asked.seat, g.asked.cancel = seat, cancel
	g.asked.deadline.arm(g.clock, g.timing.BaseTurn, func(token uint64) {
		g.post(func() {
			g.guard("AI player failed", func() error {
				return g.agentAnswered(agentAnswer{token: token, seat: seat, err: errAgentDeadline})
			})
		})
	})

	token := g.asked.deadline.token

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

// agentDecided plays the answer, a server-run bot's only once a human would have made that move. A bot
// that failed takes the time of the move played for it.
func (g *game) agentDecided(view play.SeatView, answer agentAnswer) error {
	delay := g.m.cfg.BotDelay
	if delay == nil || !g.isBotSeat(answer.seat) || answer.panicked != nil || !g.asked.awaits(answer.token) {
		return g.agentAnswered(answer)
	}

	decision, action := view.Decision.Value, answer.action
	if answer.err != nil {
		action = unansweredAction(decision, nil)
	}

	due := g.waitOpenedAt.Add(delay(botPaceOf(view.Record, decision, action), g.timing.BaseTurn))
	left := due.Sub(g.clock.Now())
	if left <= 0 {
		return g.agentAnswered(answer)
	}

	g.asked.deadline.arm(g.clock, left, func(token uint64) {
		g.post(func() {
			g.guard("AI player failed", func() error {
				answer.token = token
				return g.agentAnswered(answer)
			})
		})
	})

	return nil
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
	if !g.asked.take(answer.token) || !g.wait.awaits(answer.seat) || !g.isAISeat(answer.seat) {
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

	return g.followEngine(events, play.Some(seat))
}
