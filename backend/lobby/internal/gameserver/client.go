package gameserver

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/url"
	"strconv"
	"time"
)

const (
	maxConnections      = 100
	maxIdleConnections  = 20
	idleConnectionLimit = 2 * time.Second

	createTimeout        = 10 * time.Second
	withdrawTimeout      = 2 * time.Second
	playingLookupTimeout = 2 * time.Second
	seatLookupTimeout    = 2 * time.Second
	gameListTimeout      = 2 * time.Second
	statusTimeout        = 2 * time.Second
	replayExportTimeout  = 10 * time.Second
	handAnalysisTimeout  = 5 * time.Second
	tileImageTimeout     = 5 * time.Second
	observeTimeout       = 2 * time.Second
)

var (
	ErrNotFound       = errors.New("the game server has no such resource")
	ErrUnfinished     = errors.New("the replay has no game end")
	ErrSecretRefused  = errors.New("the game server refused the internal API secret: AUTH_INTERNAL_API_SECRET differs between the servers")
	ErrMalformed      = errors.New("the game server answered a malformed body")
	errUnexpectedCode = errors.New("the game server answered an unexpected status")
)

type RefusedError struct {
	Status int
	Code   string
}

func (e *RefusedError) Error() string {
	return fmt.Sprintf("the game server refused with %d: %s", e.Status, e.Code)
}

type Client struct {
	baseURL string
	secret  string
	http    *http.Client
	logger  *slog.Logger
}

func New(baseURL, internalAPISecret string, logger *slog.Logger) *Client {
	transport := http.DefaultTransport.(*http.Transport).Clone()
	transport.MaxConnsPerHost = maxConnections
	transport.MaxIdleConnsPerHost = maxIdleConnections
	transport.IdleConnTimeout = idleConnectionLimit
	return &Client{baseURL: baseURL, secret: internalAPISecret, logger: logger, http: &http.Client{
		Transport:     transport,
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}}
}

type answer struct {
	status int
	body   []byte
}

func (c *Client) call(
	ctx context.Context, timeout time.Duration, method, path string, query url.Values, body any,
) (answer, error) {
	ctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()

	target := c.baseURL + path
	if len(query) > 0 {
		target += "?" + query.Encode()
	}

	var payload io.Reader
	if body != nil {
		encoded, err := json.Marshal(body)
		if err != nil {
			return answer{}, fmt.Errorf("encode %s %s: %w", method, path, err)
		}

		payload = bytes.NewReader(encoded)
	}

	req, err := http.NewRequestWithContext(ctx, method, target, payload)
	if err != nil {
		return answer{}, fmt.Errorf("build %s %s: %w", method, path, err)
	}

	req.Header.Set("Authorization", "Bearer "+c.secret)
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}

	resp, err := c.http.Do(req)
	if err != nil {
		return answer{}, fmt.Errorf("%s %s: %w", method, path, err)
	}
	defer func() { _ = resp.Body.Close() }()

	read, err := io.ReadAll(resp.Body)
	if err != nil {
		return answer{}, fmt.Errorf("read %s %s: %w", method, path, err)
	}

	if resp.StatusCode == http.StatusUnauthorized {
		return answer{}, ErrSecretRefused
	}

	return answer{status: resp.StatusCode, body: read}, nil
}

func unexpected(a answer) error {
	return fmt.Errorf("%w: %d", errUnexpectedCode, a.status)
}

func gamePath(gameID string) string {
	return "/games/" + url.PathEscape(gameID)
}

func playerPath(userID string) string {
	return "/players/" + url.PathEscape(userID)
}

type NewGamePlayer struct {
	Name       string `json:"name"`
	UserID     string `json:"user_id"`
	GameTicket string `json:"game_ticket"`
	Character  *int   `json:"character,omitempty"`
}

type NewGame struct {
	GameID       string          `json:"game_id"`
	Players      []NewGamePlayer `json:"players"`
	NumAIPlayers int             `json:"num_ai_players"`
	FixedSeats   bool            `json:"fixed_seats,omitzero"`

	TurnSeconds         *int  `json:"turn_seconds,omitempty"`
	BankSeconds         *int  `json:"bank_seconds,omitempty"`
	ObserveDelaySeconds *int  `json:"observe_delay_seconds,omitempty"`
	Hints               *bool `json:"hints,omitempty"`
}

// CreateGame asks for a pending game: nil on 201, ErrSecretRefused on 401, a *RefusedError on another
// answer, any other error when none came: the game may exist anyway, so the caller withdraws it.
func (c *Client) CreateGame(ctx context.Context, game NewGame) error {
	a, err := c.call(ctx, createTimeout, http.MethodPost, "/games", nil, game)
	if err != nil {
		return err
	}

	if a.status == http.StatusCreated {
		return nil
	}

	var refusal struct {
		Error string `json:"error"`
	}
	if json.Unmarshal(a.body, &refusal) != nil || refusal.Error == "" {
		refusal.Error = string(a.body)
	}

	return &RefusedError{Status: a.status, Code: refusal.Error}
}

// WithdrawGame drops a game whose creation went unanswered, at best effort and even once ctx is done:
// a failure is logged and leaves an orphan, if any, to the game server's pending timeout.
func (c *Client) WithdrawGame(ctx context.Context, gameID string) {
	a, err := c.call(context.WithoutCancel(ctx), withdrawTimeout, http.MethodDelete, gamePath(gameID), nil, nil)
	switch {
	case err != nil:
		c.logger.Warn("game withdrawal failed, an orphan holds its players until its pending timeout",
			"game_id", gameID, "error", err)
	case a.status != http.StatusNoContent:
		c.logger.Warn("game server kept the withdrawn game", "game_id", gameID, "status", a.status)
	default:
		c.logger.Info("game withdrawn", "game_id", gameID)
	}
}

// IsPlaying reports whether the user has a seat in a game. It fails open: a failed lookup is logged
// and counts as not playing, so a game server outage never locks users out of rooms and standby.
func (c *Client) IsPlaying(ctx context.Context, userID string) bool {
	a, err := c.call(ctx, playingLookupTimeout, http.MethodGet, playerPath(userID), nil, nil)
	if err != nil {
		c.logger.Warn("playing lookup failed, treating the user as not playing", "error", err)
		return false
	}

	if a.status != http.StatusOK && a.status != http.StatusNotFound {
		c.logger.Warn("playing lookup got an unexpected status, treating the user as not playing", "status", a.status)
	}

	return a.status == http.StatusOK
}

type Seat struct {
	GameID      string `json:"game_id"`
	GameTicket  string `json:"game_ticket"`
	SeatVersion int    `json:"seat_version"`
}

// Handoff is what a player needs to reach their seat: the game, its socket URL, their ticket, the
// seat version a client names to take the seat over, and where the game client lives.
type Handoff struct {
	GameID        string `json:"game_id"`
	WSURL         string `json:"ws_url"`
	GameTicket    string `json:"game_ticket"`
	SeatVersion   int    `json:"seat_version"`
	GameClientURL string `json:"game_client_url"`
}

// Handoff is the seat's handoff on the game server whose sockets live at wsURL.
func (s Seat) Handoff(wsURL, gameClientURL string) Handoff {
	return Handoff{
		GameID:        s.GameID,
		WSURL:         wsURL + "/ws/" + s.GameID,
		GameTicket:    s.GameTicket,
		SeatVersion:   s.SeatVersion,
		GameClientURL: gameClientURL,
	}
}

// SeatOf answers the seat the user holds in a live game with its exact ticket, or ErrNotFound when
// they hold none. It never fails open: any other failure is an error.
func (c *Client) SeatOf(ctx context.Context, userID string) (Seat, error) {
	a, err := c.call(ctx, seatLookupTimeout, http.MethodGet, playerPath(userID)+"/game-session", nil, nil)
	if err != nil {
		return Seat{}, err
	}

	switch a.status {
	case http.StatusOK:
	case http.StatusNotFound:
		return Seat{}, ErrNotFound
	default:
		return Seat{}, unexpected(a)
	}

	var seat Seat
	if json.Unmarshal(a.body, &seat) != nil || seat.GameID == "" || seat.GameTicket == "" || seat.SeatVersion < 0 {
		return Seat{}, ErrMalformed
	}

	return seat, nil
}

type PlayingGame struct {
	GameID              string   `json:"game_id"`
	StartedAt           float64  `json:"started_at"`
	GameType            string   `json:"game_type"`
	Players             []string `json:"players"`
	ObserveDelaySeconds int      `json:"observe_delay_seconds"`
}

type PlayingGames struct {
	Games          []PlayingGame `json:"games"`
	PlayingUserIDs []string      `json:"playing_user_ids"`
}

// PlayingGames lists every game the game server plays, oldest first, and every user it seats,
// pending games included; any failure is an error, never an empty list.
func (c *Client) PlayingGames(ctx context.Context) (PlayingGames, error) {
	a, err := c.call(ctx, gameListTimeout, http.MethodGet, "/games", nil, nil)
	if err != nil {
		return PlayingGames{}, err
	}

	if a.status != http.StatusOK {
		return PlayingGames{}, unexpected(a)
	}

	var games PlayingGames
	if json.Unmarshal(a.body, &games) != nil || games.Games == nil || games.PlayingUserIDs == nil {
		return PlayingGames{}, ErrMalformed
	}

	return games, nil
}

type Status struct {
	ActiveGames  int `json:"active_games"`
	PendingGames int `json:"pending_games"`
}

// Status answers the game server's live game counts, or false, logged, when they cannot be read, so
// a caller shows them as unavailable rather than as zero.
func (c *Client) Status(ctx context.Context) (Status, bool) {
	a, err := c.call(ctx, statusTimeout, http.MethodGet, "/status", nil, nil)
	if err != nil {
		c.logger.Warn("game server status lookup failed", "error", err)
		return Status{}, false
	}

	var status Status
	if a.status != http.StatusOK || json.Unmarshal(a.body, &status) != nil || status.ActiveGames < 0 ||
		status.PendingGames < 0 {
		c.logger.Warn("game server status lookup got an unexpected answer", "status", a.status)
		return Status{}, false
	}

	return status, true
}

const (
	TenhouXML  = "tenhou"
	TenhouJSON = "tenhou6"
)

// TenhouReplay converts a stored replay with the game server's export (TenhouXML or TenhouJSON):
// ErrNotFound when no such replay is stored, ErrUnfinished for a failed game's replay.
func (c *Client) TenhouReplay(ctx context.Context, gameID, export string) ([]byte, error) {
	a, err := c.call(ctx, replayExportTimeout, http.MethodGet, "/replays/"+url.PathEscape(gameID)+"/"+export, nil, nil)
	if err != nil {
		return nil, err
	}

	switch a.status {
	case http.StatusOK:
		return a.body, nil
	case http.StatusNotFound:
		return nil, ErrNotFound
	case http.StatusUnprocessableEntity:
		return nil, ErrUnfinished
	default:
		return nil, unexpected(a)
	}
}

// HandAnalysis answers the game server's JSON analysis of the hand q in mpsz notation as is; a hand
// it refuses is a *RefusedError with its code.
func (c *Client) HandAnalysis(ctx context.Context, q string) ([]byte, error) {
	return c.refusableGet(ctx, handAnalysisTimeout, "/analysis/hand", url.Values{"q": {q}})
}

// TileImage answers the game server's SVG of the tiles written notation, upright tiles height pixels
// tall when hasHeight; a notation or height it refuses is a *RefusedError with its code.
func (c *Client) TileImage(ctx context.Context, notation, height string, hasHeight bool) ([]byte, error) {
	query := url.Values{"q": {notation}}
	if hasHeight {
		query.Set("h", height)
	}

	return c.refusableGet(ctx, tileImageTimeout, "/tiles", query)
}

func (c *Client) refusableGet(ctx context.Context, timeout time.Duration, path string, query url.Values) ([]byte, error) {
	a, err := c.call(ctx, timeout, http.MethodGet, path, query, nil)
	if err != nil {
		return nil, err
	}

	switch a.status {
	case http.StatusOK:
		return a.body, nil
	case http.StatusBadRequest:
		var refusal struct {
			Error string `json:"error"`
		}
		if json.Unmarshal(a.body, &refusal) != nil || refusal.Error == "" {
			return nil, ErrMalformed
		}

		return nil, &RefusedError{Status: a.status, Code: refusal.Error}
	default:
		return nil, unexpected(a)
	}
}

// Observe answers a live game's delayed observer records from record from on, the game server's
// MessagePack unread; ErrNotFound when it observes no such game.
func (c *Client) Observe(ctx context.Context, gameID string, from int) ([]byte, error) {
	a, err := c.call(ctx, observeTimeout, http.MethodGet, gamePath(gameID)+"/observe",
		url.Values{"from": {strconv.Itoa(from)}}, nil)
	if err != nil {
		return nil, err
	}

	switch a.status {
	case http.StatusOK:
		return a.body, nil
	case http.StatusNotFound:
		return nil, ErrNotFound
	default:
		return nil, unexpected(a)
	}
}
