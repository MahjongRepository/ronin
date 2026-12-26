package game

import (
	"math"
	"math/bits"
	"slices"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine/internal/offer"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/internal/record"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/internal/rng"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/internal/round"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/internal/rules"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/internal/wall"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
)

const scoreStep = 100

func tablePoints(ruleset rules.Ruleset, table tile.Table) int {
	return ruleset.StartingScore * table.SeatCount()
}

type walls struct {
	seed  play.Option[rng.Seed]
	fixed []wall.Wall
}

func (w *walls) wallFor(p position, table tile.Table) (wall.Wall, bool) {
	if w.seed.OK {
		return wall.FromSeed(w.seed.Value, p.roundNumber, p.dealer, table), true
	}

	if len(w.fixed) == 0 {
		return wall.Wall{}, false
	}

	next := w.fixed[0]
	w.fixed = w.fixed[1:]
	return next, true
}

// Game is the full state of a game. Its zero value is no game; build one with New.
type Game struct {
	phase           play.Phase
	header          play.RoundHeader
	points          round.Points
	round           round.Round
	history         []play.FinishedRound
	firstDealer     tile.Seat
	firstDealerDice [2]tile.Dice
	uniqueDealers   int
	walls           walls
	next            play.Option[position]
	standings       play.Option[play.Standings]
	drawPending     bool
	ruleset         play.Ruleset
}

func New(
	ruleset play.Ruleset, source play.WallSource, start play.Option[play.StartPosition],
) (Game, []play.Emitted, error) {
	if !rules.Known(ruleset) {
		return Game{}, nil, play.UnknownRulesetError{Ruleset: ruleset}
	}

	settings := rules.Of(ruleset)
	g := Game{firstDealerDice: [2]tile.Dice{{First: 1, Second: 1}, {First: 1, Second: 1}}, ruleset: ruleset}
	if seeded, ok := source.(play.Seeded); ok {
		seed := rng.Seed(seeded.Seed)
		dealer, first, second := rng.FirstDealer(seed, g.table())
		g.firstDealer, g.firstDealerDice, g.walls.seed = dealer, [2]tile.Dice{first, second}, play.Some(seed)
	}

	if start.OK {
		if err := checkStart(start.Value, ruleset); err != nil {
			return Game{}, nil, err
		}
	}

	fixed, err := fixedWalls(source, g.table())
	if err != nil {
		return Game{}, nil, err
	}

	g.walls.fixed = fixed
	at := start.Value
	if !start.OK {
		at = play.StartPosition{Dealer: g.firstDealer}
		for seat := range g.table().Seats() {
			at.Scores[seat.Index()] = settings.StartingScore
		}
	}

	p := position{
		roundNumber:   at.RoundNumber,
		dealer:        at.Dealer,
		wind:          at.Wind,
		uniqueDealers: uniqueDealersAt(at.Wind, g.table().Distance(at.Dealer, g.firstDealer)+1, g.table()),
		honba:         at.Honba,
	}
	w, ok := g.walls.wallFor(p, g.table())
	if !ok {
		return Game{}, nil, NoFixedWallError{}
	}

	g.points = round.NewPoints(at.Scores, at.RiichiSticks, settings.RiichiStickValue)
	secretWall := w.Tiles()
	g.deal(p, w)
	events := []play.Emitted{toAll(play.GameStarted{
		FirstDealer: g.firstDealer, Dice: g.firstDealerDice, Ruleset: ruleset, AkaDora: settings.AkaDora,
		RiichiStickValue: settings.RiichiStickValue,
	})}
	return g, append(events, g.roundStartedEvents(secretWall)...), nil
}

func fixedWalls(source play.WallSource, table tile.Table) ([]wall.Wall, error) {
	switch s := source.(type) {
	case play.Fixed:
		if table != tile.FourPlayer {
			return nil, WallsOffTableError{}
		}

		return buildWalls(s.Walls, wall.FromTiles)
	case play.SanmaFixed:
		if table != tile.ThreePlayer {
			return nil, WallsOffTableError{}
		}

		return buildWalls(s.Walls, wall.SanmaFromTiles)
	case play.Seeded:
	}

	return nil, nil
}

func buildWalls[T any](listed []T, build func(T) (wall.Wall, error)) ([]wall.Wall, error) {
	var built []wall.Wall
	for _, tiles := range listed {
		w, err := build(tiles)
		if err != nil {
			return nil, InvalidWallError{Err: err}
		}

		built = append(built, w)
	}

	return built, nil
}

func (g *Game) settings() rules.Ruleset {
	return rules.Of(g.ruleset)
}

func (g *Game) table() tile.Table {
	return g.ruleset.Table()
}

func checkStart(start play.StartPosition, ruleset play.Ruleset) error {
	settings, table, winds := rules.Of(ruleset), ruleset.Table(), ruleset.Length().Winds()
	if settings.Extension {
		winds++
	}

	switch {
	case int(start.Wind) >= winds:
		return StartInUnplayedWindError{}
	case start.Dealer.Index() >= table.SeatCount(),
		slices.ContainsFunc(start.Scores[table.SeatCount():], func(score int) bool { return score != 0 }):
		return StartOutsideTableError{}
	}

	for seat := range table.Seats() {
		score := start.Scores[seat.Index()]
		if score%scoreStep != 0 {
			return StartScoreOffHundredsError{Seat: seat}
		}

		if settings.Tobi.Busts(score) {
			return StartScoreBelowTobiError{Seat: seat}
		}
	}

	if start.Honba < 0 || start.RiichiSticks < 0 {
		return NegativeStartCountError{}
	}

	var found wideSum
	found.hi, found.lo = bits.Mul64(uint64(start.RiichiSticks), uint64(settings.RiichiStickValue))
	for _, score := range start.Scores {
		found = found.plus(score)
	}

	if expected := tablePoints(settings, table); found != (wideSum{}).plus(expected) {
		return StartPointsOffTotalError{Found: found.saturated(), Expected: expected}
	}

	return nil
}

// wideSum is a two's-complement 128-bit total, exact whatever order its int terms come in.
type wideSum struct{ hi, lo uint64 }

func (s wideSum) plus(v int) wideSum {
	lo, carry := bits.Add64(s.lo, uint64(v), 0)
	hi, _ := bits.Add64(s.hi, uint64(int64(v)>>63), carry)
	return wideSum{hi: hi, lo: lo}
}

func (s wideSum) saturated() int {
	switch {
	case s.hi == uint64(int64(s.lo)>>63):
		return int(int64(s.lo))
	case int64(s.hi) < 0:
		return math.MinInt
	default:
		return math.MaxInt
	}
}

func uniqueDealersAt(wind tile.Wind, roundInWind int, table tile.Table) int {
	return int(wind)*table.SeatCount() + roundInWind
}

func (g *Game) deal(p position, w wall.Wall) {
	g.header = play.RoundHeader{
		RoundNumber:  p.roundNumber,
		Wind:         p.wind,
		RoundInWind:  g.table().Distance(p.dealer, g.firstDealer) + 1,
		Dealer:       p.dealer,
		Honba:        p.honba,
		RiichiSticks: g.points.RiichiSticks(),
		Dice:         w.Dice(),
	}
	g.uniqueDealers = p.uniqueDealers
	g.round = round.Deal(w, p.dealer, p.wind, g.ruleset)
	g.next = play.Option[position]{}
	g.phase = play.PhasePlaying
	g.drawPending = true
}

func (g *Game) roundStartedEvents(secretWall []tile.TileID) []play.Emitted {
	w := g.round.Wall()
	events := make([]play.Emitted, 0, tile.MaxSeats)
	for seat := range g.table().Seats() {
		events = append(events, toSeat(seat, play.RoundStarted{
			Seat:           seat,
			Header:         g.header,
			Scores:         g.points.Scores(),
			Hand:           g.round.Hand(seat),
			DoraIndicators: w.DoraIndicators(),
			LiveTiles:      w.LiveCount(),
			SecretWall:     slices.Clone(secretWall),
		}))
	}

	return events
}

func (g Game) DealNextRound() (Game, []play.Emitted, play.Option[play.Refusal]) {
	if !g.next.OK {
		return g, nil, notAwaited(play.CodeWrongPhase)
	}

	next := g
	w, ok := next.walls.wallFor(g.next.Value, g.table())
	if !ok {
		ended := next.endGame(play.EndFixedWallsDealt)
		return next, []play.Emitted{ended}, play.Option[play.Refusal]{}
	}

	secretWall := w.Tiles()
	next.deal(g.next.Value, w)
	return next, next.roundStartedEvents(secretWall), play.Option[play.Refusal]{}
}

// Begin makes the dealer's first draw of the round just dealt and returns its events. Unless the
// game awaits play.AwaitingDealt it is refused as not awaited.
func (g Game) Begin() (Game, []play.Emitted, play.Option[play.Refusal]) {
	if !g.drawPending {
		return g, nil, notAwaited(play.CodeWrongPhase)
	}

	next := g
	next.drawPending = false
	events := next.round.Begin()
	return next, events, play.Option[play.Refusal]{}
}

// Awaiting returns what the game waits for now.
func (g Game) Awaiting() play.Awaiting {
	switch g.phase {
	case play.PhaseRoundOver:
		return play.AwaitingRoundOver{}
	case play.PhaseGameOver:
		return play.AwaitingGameOver{}
	case play.PhasePlaying:
	}

	if g.drawPending {
		return play.AwaitingDealt{}
	}

	if prompt := g.round.Prompt(); prompt.OK {
		return play.AwaitingCall{Seats: prompt.Value.Pending()}
	}

	return play.AwaitingTurn{Seat: g.round.Current()}
}

func (g Game) isTurnOf(seat tile.Seat) bool {
	turn, ok := g.Awaiting().(play.AwaitingTurn)
	return ok && turn.Seat == seat
}

// Outranked reports whether seat owes an answer to the call prompt that can no longer change
// its outcome, since another seat's claim outranks every offer it holds.
func (g Game) Outranked(seat tile.Seat) bool {
	return g.isCallFor(seat) && !g.round.Prompt().Value.Decides(seat)
}

func (g Game) isCallFor(seat tile.Seat) bool {
	prompt := g.round.Prompt()
	return g.phase == play.PhasePlaying && prompt.OK && prompt.Value.IsPending(seat)
}

func (g Game) LegalActions(seat tile.Seat) []play.Action {
	if g.isCallFor(seat) {
		return g.round.Prompt().Value.Offers(seat)
	}

	if !g.isTurnOf(seat) {
		return nil
	}

	return g.round.TurnActions(seat, g.points.Score(seat))
}

func (g Game) DefaultAction(seat tile.Seat) (play.Action, bool) {
	if g.isCallFor(seat) {
		return play.PassAction(), true
	}

	return g.turnDefault(g.LegalActions(seat))
}

func (g Game) turnDefault(legal []play.Action) (play.Action, bool) {
	if drawn := g.round.Drawn(); drawn.OK && slices.Contains(legal, play.DiscardAction(drawn.Value)) {
		return play.DiscardAction(drawn.Value), true
	}

	for _, action := range slices.Backward(legal) {
		if action.Kind() == play.ActionDiscard {
			return action, true
		}
	}

	return play.Action{}, false
}

// Decision returns the prompt of seat; false for a seat that is not awaited.
func (g Game) Decision(seat tile.Seat) (play.Decision, bool) {
	legal := g.LegalActions(seat)
	fallback, ok := play.PassAction(), true
	if !g.isCallFor(seat) {
		fallback, ok = g.turnDefault(legal)
	}

	if !ok {
		return play.Decision{}, false
	}

	return play.Decision{Seat: seat, Context: g.decisionContext(), Legal: legal, Default: fallback}, true
}

func (g Game) decisionContext() play.DecisionContext {
	if prompt := g.round.Prompt(); prompt.OK {
		p := prompt.Value
		return play.Call{
			Tile:   p.Tile(),
			From:   p.From(),
			Source: p.Source(),
			Houtei: offer.IsHoutei(g.round.LiveTiles(), p.Source()),
		}
	}

	if drawn := g.round.Drawn(); drawn.OK {
		return play.TurnAfterDraw{
			Drawn:   drawn.Value,
			Rinshan: g.round.Rinshan(),
			Haitei:  offer.IsHaitei(g.round.LiveTiles(), g.round.Rinshan()),
		}
	}

	return play.TurnAfterCall{Kuikae: g.round.Kuikae()}
}

func (g Game) Act(seat tile.Seat, action play.Action) (Game, []play.Emitted, play.Option[play.Refusal]) {
	if g.phase != play.PhasePlaying || g.drawPending {
		return g, nil, notAwaited(play.CodeWrongPhase)
	}

	if !action.AnswersCall() && !g.isTurnOf(seat) {
		return g, nil, notAwaited(play.CodeSeatNotAwaited)
	}

	next := g
	var t round.Transition
	var refusal play.Option[play.Refusal]
	if action.AnswersCall() {
		t, refusal = next.round.AnswerCall(seat, action, g.header.Honba, &next.points)
	} else {
		t, refusal = next.turnAction(seat, action)
	}

	if refusal.OK {
		return g, nil, refusal
	}

	if t.Ended != nil {
		events := next.finishRound(t.Events, t.Ended)
		return next, events, play.Option[play.Refusal]{}
	}

	furiten := next.round.ReportFuriten()
	return next, append(t.Events, furiten...), play.Option[play.Refusal]{}
}

func (g *Game) turnAction(seat tile.Seat, action play.Action) (round.Transition, play.Option[play.Refusal]) {
	id, _ := action.Tile()
	kan, _ := action.Kan()
	switch action.Kind() {
	case play.ActionDiscard:
		return g.round.Discard(seat, id, &g.points)
	case play.ActionRiichi:
		return g.round.DeclareRiichi(seat, id, &g.points)
	case play.ActionTsumo:
		return g.round.Tsumo(seat, g.header.Honba, g.points)
	case play.ActionKyuushu:
		return g.round.Kyuushu(seat)
	case play.ActionKan:
		return g.round.DeclareKan(seat, kan, id)
	case play.ActionNuki:
		return g.round.DeclareNuki(seat, id)
	case play.ActionRon, play.ActionPass, play.ActionPon, play.ActionChi:
	}

	return round.Transition{}, play.Some(play.Refusal{Kind: play.RefusalNotOffered, Code: play.CodeNotOffered})
}

func (g *Game) finishRound(events []play.Emitted, result play.RoundResult) []play.Emitted {
	g.points.ApplyChanges(result.TotalScoreChanges())
	switch result.(type) {
	case play.Tsumo, play.Ron:
		g.points.ClearSticks()
	case play.ExhaustiveDraw, play.Abortive:
	}

	ended := position{
		roundNumber:   g.header.RoundNumber,
		dealer:        g.header.Dealer,
		wind:          g.header.Wind,
		uniqueDealers: g.uniqueDealers,
		honba:         g.header.Honba,
	}

	next := ended.after(result, g.table())
	cause, ends := gameEndCause(ended, next, result, g.points.Scores(), g.firstDealer, g.ruleset)

	var riichiSeats []tile.Seat
	for seat := range g.table().Seats() {
		if g.round.InRiichi(seat) {
			riichiSeats = append(riichiSeats, seat)
		}
	}

	g.history = append(slices.Clip(g.history), play.FinishedRound{
		Header:      g.header,
		Result:      result,
		RiichiSeats: riichiSeats,
	})

	events = append(events, toAll(play.RoundEnded{
		Result:       result,
		Scores:       g.points.Scores(),
		RiichiSticks: g.points.RiichiSticks(),
	}))
	if !ends {
		g.next = play.Some(next)
		g.phase = play.PhaseRoundOver
		return events
	}

	return append(events, g.endGame(cause))
}

func (g *Game) endGame(cause play.GameEndCause) play.Emitted {
	standings := finalStandings(g.points.Scores(), g.points.RiichiSticks(), g.firstDealer, cause, g.settings(), g.table())
	g.points.SetFinal(standings.Scores)
	g.standings = play.Some(standings)
	g.next = play.Option[position]{}
	g.phase = play.PhaseGameOver
	return toAll(play.GameEnded{Standings: standings})
}

func (g Game) SeatView(seat tile.Seat) play.SeatView {
	decision, awaited := g.Decision(seat)
	var drawn play.Option[tile.TileID]
	if turn, afterDraw := decision.Context.(play.TurnAfterDraw); afterDraw {
		drawn = play.Some(turn.Drawn)
	}

	var result play.RoundResult
	latestDiscard := g.round.LatestDiscard()
	if g.phase != play.PhasePlaying && len(g.history) > 0 {
		result = g.history[len(g.history)-1].Result
		latestDiscard = play.Option[tile.Seat]{}
	}

	var players [tile.MaxSeats]play.PublicSeat
	for player := range g.table().Seats() {
		players[player.Index()] = play.PublicSeat{
			Seat:        player,
			Score:       g.points.Score(player),
			ClosedTiles: len(g.round.Hand(player)),
			River:       g.round.River(player),
			Melds:       g.round.Melds(player),
			Norths:      g.round.Norths(player),
			Riichi:      g.round.Riichi(player),
			Pao:         g.round.Pao(player),
		}
	}

	seen := play.SeatRecord{
		Ruleset:          g.ruleset,
		Seat:             seat,
		Hand:             g.round.Hand(seat),
		Drawn:            drawn,
		Furiten:          g.round.ShownFuriten(seat),
		Players:          players,
		DoraIndicators:   g.round.Wall().DoraIndicators(),
		LiveTiles:        g.round.LiveTiles(),
		RiichiSticks:     g.points.RiichiSticks(),
		Current:          g.round.Current(),
		LatestDiscard:    latestDiscard,
		Header:           g.header,
		Result:           result,
		Phase:            g.phase,
		FirstDealer:      g.firstDealer,
		FirstDealerDice:  g.firstDealerDice,
		RiichiStickValue: g.settings().RiichiStickValue,
		History:          g.history,
	}
	return play.SeatView{
		Record:   record.Clone(seen),
		Decision: play.Option[play.Decision]{Value: decision, OK: awaited},
	}
}

func (g Game) CheckOwnership() error {
	return g.round.CheckOwnership()
}

func (g Game) CheckInvariants() error {
	if err := g.CheckOwnership(); err != nil {
		return OwnershipError{Err: err}
	}

	settings, table := g.settings(), g.table()
	expected := tablePoints(settings, table)
	if found := g.points.Total(table); found != expected {
		return TablePointsError{Found: found, Expected: expected}
	}

	if !g.standings.OK {
		return nil
	}

	standings := g.standings.Value
	scores, points := 0, 0
	for seat := range table.Seats() {
		scores += standings.Scores[seat.Index()]
		points += standings.Points[seat.Index()]
	}

	placements := standings.Placements
	playing := placements[:table.SeatCount()]
	slices.Sort(playing)
	switch {
	case scores != expected:
		return FinalScoresError{Found: scores, Expected: expected}
	case points != 0:
		return FinalPointsError{Points: points}
	case !ranksFromFirst(playing, settings.SplitTiedPlaces):
		return PlacementsError{Placements: standings.Placements}
	default:
		return nil
	}
}

func ranksFromFirst(sortedPlaces []int, tiesShare bool) bool {
	for i, place := range sortedPlaces {
		sharesTheOneBefore := tiesShare && i > 0 && place == sortedPlaces[i-1]
		if place != i+1 && !sharesTheOneBefore {
			return false
		}
	}

	return true
}

// Phase returns the phase of the game.
func (g Game) Phase() play.Phase {
	return g.phase
}

// Header returns the header of the current round; after a round ends, still that round's.
func (g Game) Header() play.RoundHeader {
	return g.header
}

// Scores returns the scores by seat; once the game is over, the final ones.
func (g Game) Scores() [tile.MaxSeats]int {
	return g.points.Scores()
}

// RiichiSticks returns the riichi sticks on the table; once the game is over, 0.
func (g Game) RiichiSticks() int {
	return g.points.RiichiSticks()
}

// Standings returns the final standings, once the game is over.
func (g Game) Standings() play.Option[play.Standings] {
	return g.standings
}

// Hand returns a copy of the concealed tiles of seat, in hand order: the dealt tiles sorted by id,
// then each draw at the end.
func (g Game) Hand(seat tile.Seat) []tile.TileID {
	return g.round.Hand(seat)
}

// LiveTiles returns the tiles left in the live wall.
func (g Game) LiveTiles() int {
	return g.round.LiveTiles()
}

// History returns a copy of the finished rounds, in play order.
func (g Game) History() []play.FinishedRound {
	return slices.Clone(g.history)
}

func toAll(event play.Event) play.Emitted {
	return play.Emitted{To: play.ToAll(), Event: event}
}

func toSeat(seat tile.Seat, event play.Event) play.Emitted {
	return play.Emitted{To: play.ToSeat(seat), Event: event}
}

func notAwaited(code play.RefusalCode) play.Option[play.Refusal] {
	return play.Some(play.Refusal{Kind: play.RefusalNotAwaited, Code: code})
}
