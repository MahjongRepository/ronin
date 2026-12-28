package main

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"maps"
	"os"
	"path/filepath"
	"slices"
	"sync"
	"time"

	"github.com/MahjongRepository/ronin/backend/game/internal/bots"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
	"github.com/MahjongRepository/ronin/backend/game/internal/server"
	"github.com/MahjongRepository/ronin/backend/game/internal/session"
	"github.com/MahjongRepository/ronin/backend/game/internal/store"
	"github.com/MahjongRepository/ronin/backend/game/internal/wire"
	"github.com/MahjongRepository/ronin/backend/internal/replayfile"
)

const (
	timeGrain           = 250 * time.Millisecond
	startConfirmTimeout = 10 * time.Second
)

func scenarioTiming() session.Timing {
	timing := session.DefaultTiming()
	timing.BaseTurn = 5 * time.Second
	timing.RoundAdvance = 10 * time.Second
	timing.GameStartConfirm = startConfirmTimeout
	timing.AITurnDelay = 0
	return timing
}

func secs(seconds float64) time.Duration {
	return time.Duration(seconds * float64(time.Second))
}

type seatedGame struct {
	gameID     string
	rounds     []stagedWall
	firstRound uint32
	clock      *virtualClock
	manager    *session.Manager
	router     *server.Router
	db         *store.DB
	dir        string
	clients    map[string]*seatClient

	mu          sync.Mutex
	err         error
	disconnects []*clientSocket
	dealt       fillerDealers
	latest      uint32
}

type gameSetup struct {
	gameID      string
	players     []string
	rounds      []stagedWall
	start       play.Option[play.StartPosition]
	dealers     fillerDealers
	stage       stager
	discardHold func() time.Duration
}

type stager func([]stagedWall, play.Option[play.StartPosition], fillerDealers) (engine.Setup, error)

func stagedThenSeeded(
	rounds []stagedWall, start play.Option[play.StartPosition], dealers fillerDealers,
) (engine.Setup, error) {
	return stagedSetup(stagedSeed(), rounds, start, dealers)
}

func stagedSanmaOnly(
	rounds []stagedWall, start play.Option[play.StartPosition], _ fillerDealers,
) (engine.Setup, error) {
	return stagedSanmaSetup(rounds, start)
}

func openSeatedGame(ctx context.Context, logger *slog.Logger, setup gameSetup) (*seatedGame, error) {
	engineSetup, err := setup.stage(setup.rounds, setup.start, setup.dealers)
	if err != nil {
		return nil, fmt.Errorf("%s: %w", setup.gameID, err)
	}

	dir, err := os.MkdirTemp("", "seat-scenario-")
	if err != nil {
		return nil, err
	}

	db, err := store.Open(ctx, filepath.Join(dir, "game.db"), logger)
	if err != nil {
		return nil, errors.Join(err, os.RemoveAll(dir))
	}

	g := &seatedGame{
		gameID: setup.gameID, rounds: setup.rounds, firstRound: setup.start.Value.RoundNumber,
		clock: &virtualClock{}, db: db, dir: dir,
		clients: map[string]*seatClient{}, dealt: fillerDealers{},
	}
	g.manager, err = session.New(ctx, session.Config{
		Timing:   scenarioTiming(),
		Capacity: 1,
		DB:       db,
		Replays:  replayfile.New(filepath.Join(dir, "replays")),
		Logger:   logger,
		Bots:     bots.Defaults{},
		Clock:    g.clock,
		Seeds:    stagedSeed,
		Setup:    func(engine.Seed, play.Ruleset) engine.Setup { return engineSetup },

		DiscardHold: setup.discardHold,
	})
	if err != nil {
		return nil, errors.Join(err, db.Close(), os.RemoveAll(dir))
	}

	g.router = server.NewRouter(g.manager, logger)

	specs := make([]session.PlayerSpec, 0, len(setup.players))
	for _, name := range setup.players {
		ticket := "ticket-" + name
		g.clients[name] = &seatClient{game: g, name: name, ticket: ticket}
		specs = append(specs, session.PlayerSpec{Name: name, UserID: "user-" + name, Ticket: ticket})
	}

	g.runAt(0, func() error {
		return g.manager.CreatePendingGame(setup.gameID, specs, botsBeside(setup.players, engineSetup.Ruleset),
			session.SeatingShuffled, engineSetup.Ruleset, session.GameSettings{})
	})
	return g, nil
}

func botsBeside(players []string, ruleset play.Ruleset) []bots.Level {
	return slices.Repeat([]bots.Level{bots.Easy}, ruleset.Table().SeatCount()-len(players))
}

func (g *seatedGame) close(ctx context.Context) error {
	return errors.Join(g.manager.Shutdown(ctx), g.db.Close(), os.RemoveAll(g.dir))
}

func (g *seatedGame) fail(err error) {
	g.mu.Lock()
	defer g.mu.Unlock()

	if g.err == nil {
		g.err = fmt.Errorf("%s: %w", g.gameID, err)
	}
}

func (g *seatedGame) failure() error {
	g.mu.Lock()
	defer g.mu.Unlock()

	return g.err
}

func (g *seatedGame) observeDeal(payload wire.Map) {
	roundNumber, numbered := payload.Int(wire.KeyRoundNumber)
	dealerIndex, named := payload.Int(wire.KeyDealer)
	dealer, valid := tile.NewSeat(dealerIndex)
	if !isEvent(payload, wire.EventRoundStarted) || !numbered || !named || !valid || roundNumber < 0 {
		return
	}

	g.mu.Lock()
	defer g.mu.Unlock()

	g.dealt[uint32(roundNumber)] = dealer
	g.latest = uint32(roundNumber)
}

func (g *seatedGame) stagedRound(roundNumber uint32) (stagedWall, int, bool) {
	index := int(roundNumber) - int(g.firstRound)
	if index < 0 || index >= len(g.rounds) {
		return stagedWall{}, index, false
	}

	return g.rounds[index], index, true
}

func (g *seatedGame) latestRound() uint32 {
	g.mu.Lock()
	defer g.mu.Unlock()

	return g.latest
}

func (g *seatedGame) dealtDealers() fillerDealers {
	g.mu.Lock()
	defer g.mu.Unlock()

	return maps.Clone(g.dealt)
}

func (g *seatedGame) queueDisconnect(socket *clientSocket) {
	g.mu.Lock()
	defer g.mu.Unlock()

	g.disconnects = append(g.disconnects, socket)
}

func (g *seatedGame) nextDisconnect() (*clientSocket, bool) {
	g.mu.Lock()
	defer g.mu.Unlock()

	if len(g.disconnects) == 0 {
		return nil, false
	}

	socket := g.disconnects[0]
	g.disconnects = g.disconnects[1:]
	return socket, true
}

func (g *seatedGame) settle() {
	for {
		g.manager.Settle()
		socket, ok := g.nextDisconnect()
		if !ok {
			return
		}

		g.manager.Disconnect(socket, session.DropClientClosed)
	}
}

func (g *seatedGame) runAt(at time.Duration, step func() error) {
	if g.failure() != nil {
		return
	}

	now := g.clock.elapsed()
	switch {
	case at < now:
		g.fail(fmt.Errorf("a step at %v after the clock reached %v", at, now))
		return
	case at%timeGrain != 0:
		g.fail(fmt.Errorf("a step at %v, not a multiple of %v", at, timeGrain))
		return
	case g.clock.armedAt(at):
		g.fail(fmt.Errorf("a step at %v, the moment a server timer fires", at))
		return
	}

	for {
		fire, due := g.clock.takeDue(at)
		if !due {
			break
		}

		fire()
		g.settle()
	}

	g.clock.advanceTo(at)
	err := step()
	if err != nil {
		g.fail(err)
	}

	g.settle()
	g.requireNoRefusal()
}

func (g *seatedGame) waitUntil(at time.Duration) {
	g.runAt(at, func() error { return nil })
}

func (g *seatedGame) client(name string) *seatClient {
	return g.clients[name]
}

func (g *seatedGame) requireNoRefusal() {
	for _, name := range slices.Sorted(maps.Keys(g.clients)) {
		if err := g.clients[name].problem(); err != nil {
			g.fail(err)
		}
	}
}

func (g *seatedGame) transcripts(names ...string) ([]transcript, error) {
	g.requireNoRefusal()
	if err := g.failure(); err != nil {
		return nil, err
	}

	transcripts := make([]transcript, 0, len(names))
	for _, name := range names {
		c := g.clients[name]
		seat, events := c.recorded()
		if !seat.OK {
			return nil, fmt.Errorf("%s: %s never learned its seat", g.gameID, name)
		}

		transcripts = append(transcripts, transcript{
			gameID: g.gameID, seat: seat.Value.Index(), events: events,
		})
	}

	return transcripts, nil
}

type env struct {
	logger *slog.Logger
}

const maxDealerPasses = 8

func (e env) play(
	ctx context.Context, s *staging, setup gameSetup, script func(g *seatedGame) ([]transcript, error),
) ([]transcript, error) {
	if s.err != nil {
		return nil, s.err
	}

	setup.dealers = fillerDealers{}
	for range maxDealerPasses {
		g, err := openSeatedGame(ctx, e.logger, setup)
		if err != nil {
			return nil, err
		}

		transcripts, playErr := script(g)
		playErr = errors.Join(playErr, s.err)
		dealt := g.dealtDealers()
		closeErr := g.close(ctx)
		if closeErr != nil {
			return nil, errors.Join(playErr, closeErr)
		}

		if s.err != nil || fillersMatch(setup.rounds, setup.start, setup.dealers, dealt) {
			return transcripts, playErr
		}

		setup.dealers = dealt
	}

	return nil, fmt.Errorf("%s: the seed's later rounds found no dealers in %d passes", setup.gameID, maxDealerPasses)
}

func fillersMatch(
	rounds []stagedWall, start play.Option[play.StartPosition], planned, dealt fillerDealers,
) bool {
	first := firstFillerRound(rounds, start)
	lastStaged := rounds[len(rounds)-1].dealer
	for roundNumber, dealer := range dealt {
		if roundNumber >= first && planned.of(roundNumber, lastStaged) != dealer {
			return false
		}
	}

	return true
}

func alone(gameID string, rounds ...stagedWall) gameSetup {
	return gameSetup{gameID: gameID, players: []string{player}, rounds: rounds, stage: stagedThenSeeded}
}

func withRobber(gameID string, rounds ...stagedWall) gameSetup {
	return gameSetup{gameID: gameID, players: []string{player, robber}, rounds: rounds, stage: stagedThenSeeded}
}

func (g gameSetup) inSanma() gameSetup {
	g.stage = stagedSanmaOnly
	return g
}

func (g gameSetup) holding(d time.Duration) gameSetup {
	g.discardHold = func() time.Duration { return d }
	return g
}

func (g gameSetup) from(start play.StartPosition) gameSetup {
	g.start = play.Some(start)
	return g
}
