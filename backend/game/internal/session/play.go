package session

import (
	"errors"
	"fmt"
	"iter"
	"slices"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
	"github.com/MahjongRepository/ronin/backend/game/internal/messaging"
	"github.com/MahjongRepository/ronin/backend/game/internal/store"
	"github.com/MahjongRepository/ronin/backend/game/internal/wire"
)

type waitKind uint8

const (
	waitDealt waitKind = iota
	waitTurn
	waitCall
	waitRoundOver
	waitGameOver
)

type wait struct {
	kind  waitKind
	seats []tile.Seat
}

func waitOf(awaiting play.Awaiting) wait {
	switch a := awaiting.(type) {
	case play.AwaitingDealt:
		return wait{kind: waitDealt}
	case play.AwaitingTurn:
		return wait{kind: waitTurn, seats: []tile.Seat{a.Seat}}
	case play.AwaitingCall:
		return wait{kind: waitCall, seats: slices.Clone(a.Seats)}
	case play.AwaitingRoundOver:
		return wait{kind: waitRoundOver}
	case play.AwaitingGameOver:
	}

	return wait{kind: waitGameOver}
}

func (w wait) awaits(seat tile.Seat) bool {
	return slices.Contains(w.seats, seat)
}

func opensNewWait(previous, awaiting wait, actor play.Option[tile.Seat]) bool {
	if previous.kind != awaiting.kind {
		return true
	}

	for _, seat := range awaiting.seats {
		if !previous.awaits(seat) || (actor.OK && actor.Value == seat) {
			return true
		}
	}

	return false
}

var (
	errNoDecision     = errors.New("an awaited seat has no decision")
	errNoDefault      = errors.New("a timed out seat is not awaited")
	errGameOverNoEnd  = errors.New("the game is over with no game end")
	errNoEngineAction = errors.New("a game action carries no engine action")
	errRefusedDeal    = errors.New("the engine refused to deal the next round")
	errRefusedBegin   = errors.New("the engine refused the dealer's first draw")
)

func (g *game) requireAct(seat tile.Seat, action play.Action) ([]play.Emitted, error) {
	next, events, refusal := g.engine.Act(seat, action)
	if refusal.OK {
		return nil, fmt.Errorf("session call refused: %s: %s", refusal.Value.Kind, refusal.Value.Code)
	}

	g.saveAct(seat, action)
	g.engine = next
	return events, nil
}

func (g *game) followEngine(events []play.Emitted, actor play.Option[tile.Seat]) error {
	shownAtOnce, err := g.recordReplay(events, heldFrom(events))
	if err != nil {
		return err
	}

	events = furitenAhead(events)
	shown, kept, holds := g.heldPart(events)
	err = g.closeDisplacedCalls(actor, holds)
	if err != nil {
		return err
	}

	if holds {
		err = g.holdUpdate(shown, kept, actor)
		g.showObservers(shownAtOnce)
		return err
	}

	return g.showUpdate(events, actor)
}

func (g *game) showUpdate(events []play.Emitted, actor play.Option[tile.Seat]) error {
	err := g.applyUpdate(events, actor)
	if err != nil {
		return err
	}

	g.showObserversAll()
	if g.wait.kind == waitRoundOver && g.pause == nil {
		return g.dealNextRound(actor)
	}

	g.playAIPlayers()
	return nil
}

func (g *game) applyUpdate(events []play.Emitted, actor play.Option[tile.Seat]) error {
	awaiting := waitOf(g.engine.Awaiting())
	previous, had := g.wait, g.hasWait
	g.wait, g.hasWait = awaiting, true
	opened := !had || opensNewWait(previous, awaiting, actor)
	for seat := range g.ruleset.Table().Seats() {
		if opened || !awaiting.awaits(seat) || !g.asksAISeat(seat) {
			g.asked[seat.Index()].invalidate()
		}
	}

	var openings []messaging.Opening
	if opened {
		g.openWait(events, awaiting)

		var err error
		openings, err = g.openings(awaiting)
		if err != nil {
			return err
		}
	} else {
		for _, seat := range previous.seats {
			if !awaiting.awaits(seat) {
				g.stopTimerAt(seat)
			}
		}
	}

	err := g.broadcastEvents(events, openings)
	if err != nil {
		return err
	}

	g.published = g.engine
	if opened && g.lifecycle == lifecyclePlaying {
		g.startWaitTimers()
	}

	return nil
}

func (g *game) closeDisplacedCalls(actor play.Option[tile.Seat], outcomeHeld bool) error {
	if !g.hasWait || g.wait.kind != waitCall {
		return nil
	}

	awaiting := waitOf(g.engine.Awaiting())
	for _, seat := range g.wait.seats {
		p := g.atSeat(seat)
		if awaiting.awaits(seat) || (actor.OK && actor.Value == seat) || p == nil {
			continue
		}

		err := closeCallOf(p, p.decisionID, outcomeHeld)
		if err != nil {
			return err
		}
	}

	return nil
}

func closeCallOf(p *participant, waitID int, promptStaysUp bool) error {
	p.closedCalls = append(p.closedCalls, waitID)
	if !promptStaysUp || p.conn == nil {
		return nil
	}

	return send(p.conn, messaging.CallClosed())
}

func (g *game) openWait(events []play.Emitted, awaiting wait) {
	for _, p := range g.participants {
		p.timer.stop()
		p.timer.extra = 0
	}

	g.resetBanksOnDeal(events)
	g.extendFirstTurn(awaiting)

	if awaiting.kind == waitRoundOver {
		g.dropBotStickers()
		g.openRoundOverPause(events)
	}

	for p := range g.connected() {
		if g.owesDecision(p.seat) {
			p.decisionID++
		}
	}
}

func (g *game) extendFirstTurn(awaiting wait) {
	if !g.firstTurnDue || awaiting.kind != waitTurn {
		return
	}

	g.firstTurnDue = false
	for _, p := range g.participants {
		if awaiting.awaits(p.seat) {
			p.timer.extra = g.timing.DealerFirstTurn
		}
	}
}

func (g *game) owesDecision(seat tile.Seat) bool {
	if g.pause != nil {
		return g.pause.owes(seat)
	}

	return g.wait.awaits(seat)
}

func (g *game) resetBanksOnDeal(events []play.Emitted) {
	if !holdsDeal(events) {
		return
	}

	for _, p := range g.participants {
		p.timer.resetBank()
	}
}

func holdsDeal(events []play.Emitted) bool {
	return slices.ContainsFunc(events, func(e play.Emitted) bool {
		_, dealt := e.Event.(play.RoundStarted)
		return dealt
	})
}

func (g *game) openRoundOverPause(events []play.Emitted) {
	opened := pause{resultsShown: 1}
	for p := range g.connected() {
		opened.owing[p.seat.Index()] = true
	}

	if !opened.anyOwing() {
		return
	}

	for _, e := range events {
		if ended, ok := e.Event.(play.RoundEnded); ok {
			if ron, isRon := ended.Result.(play.Ron); isRon {
				opened.resultsShown = len(ron.Wins)
			}
		}
	}

	g.pause = &opened
}

func (g *game) openings(awaiting wait) ([]messaging.Opening, error) {
	openings := make([]messaging.Opening, 0, len(awaiting.seats))
	for _, seat := range awaiting.seats {
		if g.isAISeat(seat) {
			continue
		}

		view := g.engine.View(seat)
		if !view.Decision.OK {
			return nil, errNoDecision
		}

		openings = append(openings, g.openingOf(view))
	}

	return openings, nil
}

func (g *game) openingOf(view play.SeatView) messaging.Opening {
	opening := messaging.BuildOpening(view.Decision.Value)
	if g.options.Hints {
		opening.Payload = messaging.StampNoYakuDiscards(opening.Payload, engine.NoYakuDiscards(view.Record))
	}

	return opening
}

func (g *game) lazyTable() func() messaging.Table {
	var table messaging.Table
	computed := false
	return func() messaging.Table {
		if !computed {
			table = messaging.Table{
				Roster: g.roster, Record: g.engine.View(tile.Seat{}).Record, WallHash: g.currentWallHash(),
			}
			computed = true
		}

		return table
	}
}

func (g *game) currentWallHash() play.Option[string] {
	if g.replay == nil {
		return play.Option[string]{}
	}

	return g.replay.CurrentWallHash()
}

func (g *game) broadcastEvents(events []play.Emitted, openings []messaging.Opening) error {
	table := g.lazyTable()
	err := g.sendEvents(events, openings, table)
	if err != nil {
		return err
	}

	if g.wait.kind != waitGameOver {
		return nil
	}

	result, ok := gameResult(events, table)
	if !ok {
		return errGameOverNoEnd
	}

	if g.ranked {
		result.StandInsBySeat = g.standInsBySeat()
	}

	g.endGame(endCompleted, play.Some(result))
	return nil
}

func (g *game) standInsBySeat() map[int]store.StandIn {
	standIns := map[int]store.StandIn{}
	for _, p := range g.participants {
		if p.conn != nil || !p.standIn.OK {
			continue
		}

		switch p.standIn.Value {
		case wire.SeatControlAbsent:
			standIns[p.seat.Index()] = store.StandInAbsent
		case wire.SeatControlLeft:
			standIns[p.seat.Index()] = store.StandInLeft
		}
	}

	return standIns
}

func gameResult(events []play.Emitted, table func() messaging.Table) (store.Result, bool) {
	for _, e := range events {
		ended, ok := e.Event.(play.GameEnded)
		if !ok {
			continue
		}

		record := table().Record
		result := store.Result{RoundsPlayed: int(record.Header.RoundNumber) + 1}
		for _, s := range ended.Standings.Ranked(record.FirstDealer, record.Ruleset.Table()) {
			result.Placements = append(result.Placements, store.Placement{
				Seat:       s.Index(),
				Place:      ended.Standings.Placements[s.Index()],
				Score:      ended.Standings.Scores[s.Index()],
				FinalScore: ended.Standings.Points[s.Index()],
			})
		}

		return result, true
	}

	return store.Result{}, false
}

func (g *game) recordReplay(events []play.Emitted, cut int) (shownAtOnce int, err error) {
	g.feedBots(events)
	if g.replay == nil {
		return 0, nil
	}

	table := g.lazyTable()
	err = g.replay.Collect(events[:cut], table)
	if err != nil {
		return 0, err
	}

	shownAtOnce = g.replay.Len()
	return shownAtOnce, g.replay.Collect(events[cut:], table)
}

func (g *game) showObservers(upTo int) {
	if g.replay != nil {
		g.observed.follow(g.replay, upTo, g.clock.Now())
	}
}

func (g *game) showObserversAll() {
	if g.replay != nil {
		g.showObservers(g.replay.Len())
	}
}

func (g *game) sendEvents(events []play.Emitted, openings []messaging.Opening, table func() messaging.Table) error {
	for placed := range messaging.PlaceOpenings(events, openings) {
		var err error
		if placed.Opening.OK {
			err = g.sendOpening(placed.Opening.Value)
		} else {
			err = g.sendEvent(placed.Event, table)
		}
		if err != nil {
			return err
		}
	}

	return nil
}

func (g *game) sendOpening(opening messaging.Opening) error {
	p := g.atSeat(opening.Seat)
	if p == nil || p.conn == nil {
		return nil
	}

	return send(p.conn, messaging.StampOpening(opening.Payload, p.decisionID, seconds(p.timer.pastBase()), play.Option[float64]{}))
}

func (g *game) sendEvent(emitted play.Emitted, table func() messaging.Table) error {
	if started, ok := emitted.Event.(play.GameStarted); ok {
		return g.sendGameStarted(started)
	}

	if notice, ok := emitted.Event.(play.DrewNotice); ok {
		if seat, single := emitted.To.Seat(); single {
			return g.sendDrawNoticeCachedByDrawingSeat(notice, seat, table)
		}
	}

	payload, err := messaging.EventPayload(emitted.Event, table)
	if err != nil {
		return err
	}

	if emitted.To.All() {
		return g.broadcastEvent(payload, emitted)
	}

	seat, single := emitted.To.Seat()
	if !single {
		return fmt.Errorf("%T event has no audience", emitted.Event)
	}

	p := g.atSeat(seat)
	if p == nil {
		return nil
	}

	return g.sendEventTo(p, payload, emitted)
}

func (g *game) sendDrawNoticeCachedByDrawingSeat(notice play.DrewNotice, to tile.Seat, table func() messaging.Table) error {
	p := g.atSeat(to)
	if p == nil || p.conn == nil {
		return nil
	}

	frame := &g.drawNoticeFrameByDrawingSeat[notice.Seat.Index()]
	if *frame == nil {
		payload, err := messaging.EventPayload(notice, table)
		if err != nil {
			return err
		}

		*frame, err = wire.Encode(payload)
		if err != nil {
			return err
		}
	}

	p.conn.Send(*frame)
	return nil
}

func (g *game) sendGameStarted(started play.GameStarted) error {
	payload, err := messaging.EventPayload(started, func() messaging.Table { return messaging.Table{Roster: g.roster} })
	if err != nil {
		return err
	}

	for p := range g.connected() {
		stamped := messaging.StampViewerSeat(payload, p.seat)
		stamped = messaging.StampTimerSettings(stamped, g.timerSettings(p))
		err = send(p.conn, messaging.StampGameOptions(stamped, g.optionsFor(p)))
		if err != nil {
			return err
		}
	}

	return nil
}

func (g *game) optionsFor(p *participant) messaging.GameOptions {
	options := g.options
	if !g.ranked {
		return options
	}

	ranked := messaging.RankedOptions{Seats: make([]messaging.RankedSeat, len(g.start.Seats))}
	for seat := range ranked.Seats {
		if feed := g.botFeeds[seat]; feed != nil {
			ranked.Seats[seat].BotLevel = play.Some(string(feed.Level()))
		} else {
			ranked.Seats[seat].Rank = g.registeredProgressBySeatAtStart[seat].Rank
		}
	}

	if progress, registered := g.registeredProgressBySeatAtStart[p.seat.Index()]; registered {
		ranked.RegisteredRecipientStake = play.Some(messaging.RankedStake{
			OutcomesByPlace: progress.Outcomes(g.start.RankedGame()),
			Total:           progress.Total,
		})
	}

	options.Ranked = play.Some(ranked)
	return options
}

func (g *game) broadcastEvent(payload wire.Map, emitted play.Emitted) error {
	if !g.opensPause(emitted) {
		return g.broadcast(payload)
	}

	for p := range g.connected() {
		err := g.sendEventTo(p, payload, emitted)
		if err != nil {
			return err
		}
	}

	return nil
}

func (g *game) sendEventTo(p *participant, payload wire.Map, emitted play.Emitted) error {
	if p.conn == nil {
		return nil
	}

	if g.opensPause(emitted) {
		payload = messaging.StampPause(payload, p.decisionID, seconds(g.pauseTimeout()))
	}

	return send(p.conn, payload)
}

func (g *game) opensPause(emitted play.Emitted) bool {
	if g.pause == nil {
		return false
	}

	if g.pause.startsGame {
		_, dealt := emitted.Event.(play.RoundStarted)
		seat, single := emitted.To.Seat()
		return dealt && single && g.pause.owes(seat)
	}

	_, ended := emitted.Event.(play.RoundEnded)
	return ended
}

func (g *game) broadcast(m wire.Map) error {
	return g.broadcastTo(g.connected(), m)
}

func (g *game) broadcastTo(recipients iter.Seq[*participant], m wire.Map) error {
	var data []byte
	for p := range recipients {
		if data == nil {
			var err error
			data, err = wire.Encode(m)
			if err != nil {
				return err
			}
		}

		p.conn.Send(data)
	}

	return nil
}

func (g *game) timerSettings(p *participant) messaging.TimerSettings {
	return messaging.TimerSettings{
		BaseTurn:            g.timing.BaseTurn.Seconds(),
		Bank:                p.timer.bank.Seconds(),
		MaxBank:             g.timing.MaxBank.Seconds(),
		RoundAdvanceTimeout: g.timing.RoundAdvance.Seconds(),
		GameStartConfirm:    g.timing.GameStartConfirm.Seconds(),
	}
}
