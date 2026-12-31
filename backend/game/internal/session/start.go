package session

import (
	"fmt"
	"slices"
	"strconv"
	"time"

	"github.com/MahjongRepository/ronin/backend/game/internal/bots"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
	"github.com/MahjongRepository/ronin/backend/game/internal/messaging"
	"github.com/MahjongRepository/ronin/backend/game/internal/store"
	"github.com/MahjongRepository/ronin/backend/game/internal/wire"
	"github.com/MahjongRepository/ronin/backend/internal/character"
)

const botNamePrefix = "ai-"

type sessionRefusal struct {
	code    messaging.SessionErrorCode
	message string
}

func (g *game) join(conn Connection, ticket string, claim play.Option[messaging.Claim]) error {
	if g.lifecycle == lifecyclePlaying {
		sendSessionError(g.m.connLog(conn), conn, messaging.SessionJoinGameAlreadyStarted, "Game already started, use RECONNECT")
		return nil
	}

	b := g.m.bindJoining(g, conn, ticket, claim)
	switch {
	case !b.registered:
		return nil
	case b.refused.OK:
		sendSessionError(g.m.connLog(conn), conn, b.refused.Value.code, b.refused.Value.message)
		return nil
	case b.fenced:
		g.closeFenced(b.participant, conn)
		return nil
	}

	if b.replaced != nil {
		g.closeReplaced(b, conn)
	}

	return g.admit(b.participant, conn)
}

func (g *game) byTicket(ticket string) *participant {
	for _, p := range g.participants {
		if p.spec.Ticket == ticket {
			return p
		}
	}

	return nil
}

func (g *game) closeFenced(p *participant, conn Connection) {
	p.connLog(conn).Info(logStaleClaimRefused)
	conn.Close(CloseReplaced, "replaced_by_new_connection")
}

func (g *game) closeReplaced(b seatBinding, conn Connection) {
	g.logReturn(b, conn, logConnectionTakenOver, "old_connection_id", b.replaced.ID(),
		logDropReason, string(DropReplaced), logSilence, silenceMillis(b.replaced, g.clock.Now()))
	b.replaced.Close(CloseReplaced, "replaced_by_new_connection")
	g.m.stats.takeovers.Add(1)
}

func (g *game) admit(p *participant, conn Connection) error {
	err := send(conn, messaging.GameJoined(g.timing.PendingGame.Seconds()))
	if err != nil {
		return err
	}

	connected := g.connectedCount()
	p.connLog(conn).Info("player joined pending game", "connected", connected, "expected", len(g.participants))
	if connected < len(g.participants) {
		return nil
	}

	g.pending.cancel()
	return g.startGame()
}

func (g *game) pendingTimedOut(token uint64) error {
	if !g.pending.claim(token) || g.lifecycle != lifecyclePending {
		return nil
	}

	if g.connectedCount() == 0 {
		g.log.Warn("no players connected before timeout, cancelling game", "expected", len(g.participants))
		g.endGame(endAbandoned, play.Option[store.Result]{})
		return nil
	}

	g.log.Info("game starting without absent players", "absent", g.absentNames())
	return g.startGame()
}

func (g *game) absentNames() []string {
	var names []string
	for _, p := range g.participants {
		if p.conn == nil {
			names = append(names, p.spec.Name)
		}
	}

	return names
}

func (g *game) startGame() error {
	g.lifecycle = lifecyclePlaying

	seed := g.m.cfg.Seeds()
	for range g.botLevels {
		g.botCharacters = append(g.botCharacters, g.pickBotCharacter())
	}
	g.seatAll(seed)

	started, events, err := engine.NewGame(g.m.cfg.Setup(seed, g.ruleset))
	if err != nil {
		return fmt.Errorf("start the engine game: %w", err)
	}

	g.start = g.startRow(g.clock.Now())
	err = g.recordStart()
	if err != nil {
		return fmt.Errorf("claim the game id: %w", err)
	}

	g.startRecorded = !g.testPlay
	g.saveStart(seed)

	listed := g.startedGame(seed)
	g.observed = newObserverTimeline(listed)
	g.m.markPlaying(g, listed)

	g.engine = started
	g.replay = messaging.NewReplayLog(seed, g.roster)
	g.log.Info("pending game completed")
	return g.openFirstWait(events)
}

func (g *game) seatAll(seed engine.Seed) {
	names := make([]string, 0, len(g.participants))
	for _, p := range g.participants {
		names = append(names, p.spec.Name)
	}

	roster, seats, botSeats := SeatPlayers(g.id, names, g.botLevels, seed, g.seating, g.ruleset)
	for i, p := range g.participants {
		p.seat, p.seated = seats[i], true
		p.log = g.log.With("seat", p.seat.Index())
		roster.Characters[p.seat.Index()] = p.spec.Character
	}

	g.roster = roster
	for i, seat := range botSeats {
		g.roster.Characters[seat.Index()] = g.botCharacters[i]
		g.botFeeds[seat.Index()] = bots.NewFeed(g.id, seat, g.botLevels[i], g.ruleset)
	}
}

func (g *game) startedGame(seed engine.Seed) StartedGame {
	return StartedGame{
		GameID:        g.id,
		StartedAt:     g.start.StartedAt,
		GameType:      g.start.GameType,
		Turbo:         g.timer.Turbo,
		Ranked:        g.ranked,
		NamesFromEast: namesFromEast(g.roster.Names, seed, g.ruleset),
		ObserveDelay:  g.observeDelay,
	}
}

func (g *game) pickBotCharacter() play.Option[character.ID] {
	pick := g.m.cfg.Pick
	if pick == nil {
		return play.Option[character.ID]{}
	}

	characters := character.All()
	return play.Some(characters[pick(len(characters))].ID)
}

func (g *game) startRow(startedAt time.Time) store.GameStart {
	seats := make([]store.Player, g.ruleset.Table().SeatCount())
	for i := range seats {
		seats[i].Name = g.roster.Names[i]
	}

	for _, p := range g.participants {
		seats[p.seat.Index()].UserID = p.spec.UserID
	}

	return store.GameStart{
		GameID:    g.id,
		StartedAt: startedAt,
		GameType:  gameTypeOf(g.ruleset),
		Timer:     g.timer,
		Seats:     seats,
		Ranked:    g.ranked,
	}
}

func (g *game) recordStart() error {
	if g.testPlay {
		return nil
	}

	err := g.readRankedStart()
	if err != nil {
		return err
	}

	return g.m.cfg.DB.RecordStart(g.m.storeCtx, g.start)
}

func (g *game) readRankedStart() (err error) {
	if !g.ranked {
		return nil
	}

	if g.bots != nil {
		g.start.BotBinaryHash = g.bots.BinaryHash()
	}

	g.registeredProgressBySeatAtStart, err = g.m.cfg.DB.RegisteredProgressBySeat(g.m.storeCtx, g.start)
	return err
}

func gameTypeOf(ruleset play.Ruleset) string {
	isTonpusen := ruleset.Length() == play.Tonpusen
	switch ruleset.Table() {
	case tile.ThreePlayer:
		if isTonpusen {
			return store.GameTypeSanmaTonpusen
		}

		return store.GameTypeSanmaHanchan
	case tile.FourPlayer:
	}

	if isTonpusen {
		return store.GameTypeTonpusen
	}

	return store.GameTypeHanchan
}

func (g *game) openFirstWait(events []play.Emitted) error {
	if g.timing.GameStartConfirm > 0 {
		opened := pause{startsGame: true, resultsShown: 1}
		for p := range g.connected() {
			opened.owing[p.seat.Index()] = true
		}

		g.pause = &opened
	}

	_, err := g.recordReplay(events, 0)
	if err != nil {
		return err
	}

	err = g.applyUpdate(events, play.Option[tile.Seat]{})
	if err != nil {
		return err
	}

	g.showObserversAll()

	for _, p := range g.participants {
		if p.conn == nil {
			err = g.handOver(p, play.Some(wire.SeatControlAbsent))
			if err != nil {
				return err
			}
		}
	}

	if g.pause == nil {
		return g.begin(play.Option[tile.Seat]{})
	}

	return nil
}

func (g *game) begin(actor play.Option[tile.Seat]) error {
	next, events, refusal := g.engine.Begin()
	if refusal.OK {
		return errRefusedBegin
	}

	g.saveStep(savedStep{Kind: savedBegin})
	g.engine, g.firstTurnDue = next, true
	return g.followEngine(events, actor)
}

func SeatPlayers(
	gameID string, names []string, botLevels []bots.Level, seed engine.Seed, seating Seating, ruleset play.Ruleset,
) (roster messaging.Roster, playerSeats, botSeats []tile.Seat) {
	seats := seatsInOrder(len(names)+len(botLevels), seed, seating, ruleset)
	playerSeats, botSeats = splitSeats(seats, len(names), seating.BotWinds)
	roster = messaging.Roster{GameID: gameID}
	for i, seat := range playerSeats {
		roster.Names[seat.Index()] = names[i]
	}

	botNames := NameBots(names, botLevels)
	for i, seat := range botSeats {
		roster.Names[seat.Index()], roster.AI[seat.Index()] = botNames[i], true
	}

	return roster, playerSeats, botSeats
}

func splitSeats(seats []tile.Seat, playerCount int, botWinds []int) (playerSeats, botSeats []tile.Seat) {
	if len(botWinds) == 0 {
		return seats[:playerCount], seats[playerCount:]
	}

	for wind, seat := range seats {
		if !slices.Contains(botWinds, wind) {
			playerSeats = append(playerSeats, seat)
		}
	}

	for _, wind := range botWinds {
		botSeats = append(botSeats, seats[wind])
	}

	return playerSeats, botSeats
}

// NameBots names the bots a game with these players seats, one per level in order.
func NameBots(players []string, levels []bots.Level) []string {
	namer := botNamer{players: players, used: map[string]int{}}
	names := make([]string, len(levels))
	for i, level := range levels {
		names[i] = namer.next(botNamePrefix + string(level) + "-")
	}

	return names
}

type botNamer struct {
	players []string
	used    map[string]int
}

func (n botNamer) next(prefix string) string {
	for {
		n.used[prefix]++
		name := prefix + strconv.Itoa(n.used[prefix])
		if !slices.Contains(n.players, name) {
			return name
		}
	}
}

func seatsInOrder(count int, seed engine.Seed, seating Seating, ruleset play.Ruleset) []tile.Seat {
	if seating.IsFixed {
		seat, _, _ := engine.FirstDealer(seed, ruleset)
		seats := make([]tile.Seat, count)
		for i := range seats {
			seats[i], seat = seat, ruleset.Table().Next(seat)
		}

		return seats
	}

	permutation := engine.SeatPermutation(seed, ruleset)
	return permutation[:count]
}

func namesFromEast(names [tile.MaxSeats]string, seed engine.Seed, ruleset play.Ruleset) []string {
	fromEast := make([]string, ruleset.Table().SeatCount())
	seat, _, _ := engine.FirstDealer(seed, ruleset)
	for i := range fromEast {
		fromEast[i], seat = names[seat.Index()], ruleset.Table().Next(seat)
	}

	return fromEast
}
