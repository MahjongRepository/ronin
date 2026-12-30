package session

import (
	"context"
	"crypto/rand"
	"errors"
	"fmt"
	"log/slog"
	"time"

	"github.com/MahjongRepository/ronin/backend/game/internal/bots"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
	"github.com/MahjongRepository/ronin/backend/game/internal/store"
	"github.com/MahjongRepository/ronin/backend/internal/character"
	"github.com/MahjongRepository/ronin/backend/internal/replayfile"
)

const turboBaseTurn = time.Second

type Timing struct {
	BaseTurn         time.Duration
	InitialBank      time.Duration
	MaxBank          time.Duration
	DealerFirstTurn  time.Duration
	RoundAdvance     time.Duration
	PendingGame      time.Duration
	GameStartConfirm time.Duration
	AITurnDelay      time.Duration
}

// DefaultTiming returns the production pacing: 5 s turns over a 20 s bank, 15 s per round result, 30 s
// for a pending game, 10 s to confirm the start, and 1 s for each turn of a tsumogiri player.
func DefaultTiming() Timing {
	return Timing{
		BaseTurn:         5 * time.Second,
		InitialBank:      20 * time.Second,
		MaxBank:          20 * time.Second,
		DealerFirstTurn:  0,
		RoundAdvance:     15 * time.Second,
		PendingGame:      30 * time.Second,
		GameStartConfirm: 10 * time.Second,
		AITurnDelay:      time.Second,
	}
}

func (t Timing) turbo() Timing {
	t.BaseTurn = turboBaseTurn
	t.InitialBank = 3 * time.Second
	t.MaxBank = 5 * time.Second
	t.DealerFirstTurn = 3 * time.Second
	t.RoundAdvance = 3 * time.Second
	return t
}

func (t Timing) under(settings GameSettings) Timing {
	if settings.Turbo {
		return t.turbo()
	}

	t.BaseTurn = settingOr(settings.BaseTurn, t.BaseTurn)
	if settings.Bank.OK {
		t.InitialBank, t.MaxBank = settings.Bank.Value, settings.Bank.Value
	}

	t.RoundAdvance = max(t.RoundAdvance, t.BaseTurn)
	return t
}

type Clock interface {
	Now() time.Time
	AfterFunc(d time.Duration, f func()) (stop func() bool)
}

// SystemClock returns the Clock of the time package.
func SystemClock() Clock {
	return systemClock{}
}

type systemClock struct{}

func (systemClock) Now() time.Time {
	return time.Now()
}

func (systemClock) AfterFunc(d time.Duration, f func()) func() bool {
	return time.AfterFunc(d, f).Stop
}

// CloseCode is the WebSocket close code the session closes a connection with.
type CloseCode int

const (
	CloseGameEnded     CloseCode = 1000
	CloseInvalidAction CloseCode = 1008
	CloseInternalError CloseCode = 1011
	CloseAuthTimeout   CloseCode = 4001
	CloseReplaced      CloseCode = 4002
)

// Connection is a client's connection as the session uses it. SilentSince returns when its client was
// last heard, before any backlog that has just arrived over a link come back.
type Connection interface {
	ID() string
	GameID() string
	SilentSince(now time.Time) time.Time
	Send(readOnlyData []byte)
	Close(code CloseCode, reason string)
}

// PlayerSpec is one expected player of a game: its name, its lobby user id, and the game ticket the
// lobby signed for it, which keys its participant for the whole game.
type PlayerSpec struct {
	Name      string
	UserID    string
	Ticket    string
	Character play.Option[character.ID]
}

// Seating says who sits where: shuffled by the seed, or fixed in order from the first dealer. BotWinds, only in
// a fixed one, holds each bot's place counted from East; without it the bots sit after the players.
type Seating struct {
	IsFixed  bool
	BotWinds []int
}

var SeatingShuffled = Seating{}

type GameSettings struct {
	Turbo        bool
	BaseTurn     play.Option[time.Duration]
	Bank         play.Option[time.Duration]
	ObserveDelay play.Option[time.Duration]
	Hints        play.Option[bool]
	TestPlay     bool
}

func settingOr[T any](setting play.Option[T], fallback T) T {
	if setting.OK {
		return setting.Value
	}

	return fallback
}

type Agent interface {
	Decide(ctx context.Context, view play.SeatView) (play.Action, error)
}

type Bots interface {
	Levels() []bots.Level
	Decide(ctx context.Context, question bots.Question) (int, error)
	Release(gameID string)
}

type Config struct {
	Timing   Timing
	Capacity int
	DB       *store.DB
	Replays  replayfile.Dir
	Logger   *slog.Logger
	Clock    Clock
	Seeds    func() engine.Seed
	Setup    func(engine.Seed, play.Ruleset) engine.Setup
	Agent    Agent
	Bots     Bots

	Build     string
	LiveGames *store.LiveGames

	DiscardHold  func() time.Duration
	Pick         func(n int) int
	MoveDelay    func(pace MovePace, baseTurn time.Duration) time.Duration
	BotSticker   func() play.Option[time.Duration]
	ObserveDelay time.Duration
	ReturnWait   time.Duration
}

var (
	ErrGameExists    = errors.New("a game with this id already exists")
	ErrGameWithdrawn = errors.New("the game was withdrawn")
	ErrPlayerPlaying = errors.New("a player is already in a game")
	ErrAtCapacity    = errors.New("the server is at capacity")
	ErrShuttingDown  = errors.New("the server is shutting down")
	ErrPlayerCount   = errors.New("a game's players, at least one, and bots must fill its table, and a test game takes one player alone")
	ErrBotLevel      = errors.New("the server runs no bots of an asked level")
)

var ErrConfig = errors.New("invalid session config")

func (c Config) validated() (Config, error) {
	t := c.Timing
	switch {
	case c.DB == nil || c.Logger == nil:
		return c, fmt.Errorf("%w: DB and Logger are required", ErrConfig)
	case c.Build != "" && c.LiveGames == nil:
		return c, fmt.Errorf("%w: Build needs LiveGames", ErrConfig)
	case t.BaseTurn < 0 || t.GameStartConfirm < 0 || t.AITurnDelay < 0 || t.DealerFirstTurn < 0:
		return c, fmt.Errorf("%w: BaseTurn, GameStartConfirm, AITurnDelay and DealerFirstTurn must not be negative", ErrConfig)
	case t.MaxBank < t.InitialBank:
		return c, fmt.Errorf("%w: MaxBank must not be below InitialBank", ErrConfig)
	case t.InitialBank <= 0 || t.RoundAdvance <= 0 || t.PendingGame <= 0 || c.Capacity <= 0:
		return c, fmt.Errorf("%w: InitialBank, RoundAdvance, PendingGame and Capacity must be positive", ErrConfig)
	case c.ObserveDelay < 0:
		return c, fmt.Errorf("%w: ObserveDelay must not be negative", ErrConfig)
	case c.ReturnWait < 0:
		return c, fmt.Errorf("%w: ReturnWait must not be negative", ErrConfig)
	}

	if c.ObserveDelay == 0 {
		c.ObserveDelay = DefaultObserveDelay
	}

	if c.ReturnWait == 0 {
		c.ReturnWait = DefaultReturnWait
	}

	if c.Clock == nil {
		c.Clock = SystemClock()
	}

	if c.Seeds == nil {
		c.Seeds = randomSeed
	}

	if c.Setup == nil {
		c.Setup = seededSetup
	}

	if c.Agent == nil {
		c.Agent = defaultAgent{pick: c.Pick}
	}

	return c, nil
}

type defaultAgent struct {
	pick func(n int) int
}

func (a defaultAgent) Decide(_ context.Context, view play.SeatView) (play.Action, error) {
	return disguisedDefault(view.Decision.Value, a.pick), nil
}

func disguisedDefault(decision play.Decision, pick func(n int) int) play.Action {
	if _, afterCall := decision.Context.(play.TurnAfterCall); !afterCall || pick == nil {
		return decision.Default
	}

	var discards []play.Action
	for _, action := range decision.Legal {
		if action.Kind() == play.ActionDiscard {
			discards = append(discards, action)
		}
	}

	if len(discards) == 0 {
		return decision.Default
	}

	return discards[pick(len(discards))]
}

func randomSeed() engine.Seed {
	var seed engine.Seed
	_, _ = rand.Read(seed[:])
	return seed
}

func seededSetup(seed engine.Seed, ruleset play.Ruleset) engine.Setup {
	return engine.Setup{Ruleset: ruleset, Walls: play.Seeded{Seed: seed}}
}

// New returns a Manager on cfg. Store writes run under ctx, which must outlive every game: cancel
// it only to cut the shutdown's drain short.
func New(ctx context.Context, cfg Config) (*Manager, error) {
	cfg, err := cfg.validated()
	if err != nil {
		return nil, err
	}

	return newManager(ctx, cfg), nil
}
