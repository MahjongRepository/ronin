package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"maps"
	"math/rand/v2"
	"net/http"
	"net/url"
	"os"
	"slices"
	"strings"
	"time"

	"github.com/coder/websocket"
)

const (
	onlineTimeout      = 60 * time.Second
	gamesTimeout       = 900 * time.Second
	eventReadLimit     = 1 << 20
	completedEndReason = "completed"
	logFileMode        = 0o600
)

type seatResult struct {
	Name string `json:"name"`
	Seat int    `json:"seat"`
}

type tournamentEvent struct {
	Type      string       `json:"type"`
	GameID    string       `json:"game_id"`
	Players   []string     `json:"players"`
	EndReason string       `json:"end_reason"`
	Result    []seatResult `json:"result"`
}

type manager struct {
	tournamentAPI
	events *websocket.Conn
}

func manageCommand(ctx context.Context, args []string, stdout, stderr io.Writer) (err error) {
	flags, common := newFlagSet("manage", stderr)
	logPath := flags.String("log", "", "the file every response and event is written to")
	players, err := parsePlayers("manage", flags, common, args)
	if err != nil {
		return err
	}

	if *logPath == "" {
		return fmt.Errorf("manage needs -log: %w", errUsage)
	}

	logFile, err := os.OpenFile(*logPath, os.O_CREATE|os.O_APPEND|os.O_WRONLY, logFileMode)
	if err != nil {
		return err
	}
	defer func() { err = errors.Join(err, logFile.Close()) }()

	logger := slog.New(slog.NewTextHandler(io.MultiWriter(stdout, logFile), nil))
	err = manage(ctx, newTournamentAPI(common, logger), players)
	if err != nil {
		if !errors.Is(err, errLogged) {
			logger.Error("tournament run failed", "error", err)
		}

		logger.Info("tournament run FAILED")
		return errLogged
	}

	logger.Info("tournament run succeeded")
	return nil
}

func manage(ctx context.Context, api tournamentAPI, players []string) error {
	eventsURL := strings.Replace(api.lobbyURL, "http", "ws", 1) + "/ws/tournaments/" +
		url.PathEscape(api.tournament) + "/events"
	events, _, err := websocket.Dial(ctx, eventsURL, &websocket.DialOptions{ //nolint:bodyclose // websocket.Dial closes the response body itself
		HTTPClient: api.client,
		HTTPHeader: http.Header{"X-API-Key": {api.apiKey}},
	})
	if err != nil {
		return fmt.Errorf("open the events socket: %w", err)
	}
	defer func() { _ = events.Close(websocket.StatusNormalClosure, "") }()

	events.SetReadLimit(eventReadLimit)
	m := manager{tournamentAPI: api, events: events}
	m.logger.Info("events socket open, waiting for the players", "players", len(players))
	err = m.waitUntilOnline(ctx, players)
	if err != nil {
		return err
	}

	submitted, err := m.submitTables(ctx, seatTables(players))
	if err != nil {
		return err
	}

	followErr := m.followGames(ctx, submitted)
	if followErr != nil && !errors.Is(followErr, errLogged) {
		m.logger.Error("following the games failed", "error", followErr)
		followErr = errLogged
	}

	path := m.tournamentPath()
	status, body, err := m.do(ctx, http.MethodGet, path, nil)
	if err != nil {
		m.logger.Error("reading the snapshot failed", "error", err)
		return errLogged
	}

	m.logger.Info("snapshot", "request", "GET "+path, "status", status, "body", string(body))
	if status != http.StatusOK {
		return errLogged
	}

	return followErr
}

func (m manager) receiveEvent(ctx context.Context) (tournamentEvent, error) {
	_, data, err := m.events.Read(ctx)
	if err != nil {
		return tournamentEvent{}, fmt.Errorf("read the events socket: %w", err)
	}

	m.logger.Info("event", "event", string(data))
	var event tournamentEvent
	err = json.Unmarshal(data, &event)
	if err != nil {
		return tournamentEvent{}, fmt.Errorf("decode the event: %w", err)
	}

	return event, nil
}

func (m manager) waitUntilOnline(ctx context.Context, players []string) error {
	ctx, cancel := context.WithTimeoutCause(ctx, onlineTimeout, errors.New("players not online in time"))
	defer cancel()

	for {
		event, err := m.receiveEvent(ctx)
		if err != nil {
			return deadlineCause(ctx, err)
		}

		if event.Type == "presence" && !slices.ContainsFunc(players, func(player string) bool {
			return !slices.Contains(event.Players, player)
		}) {
			return nil
		}
	}
}

func deadlineCause(ctx context.Context, err error) error {
	if cause := context.Cause(ctx); cause != nil {
		return cause
	}

	return err
}

func seatTables(players []string) [][]string {
	shuffled := slices.Clone(players)
	rand.Shuffle(len(shuffled), func(i, j int) { shuffled[i], shuffled[j] = shuffled[j], shuffled[i] })
	return splitTables(shuffled)
}

func (m manager) submitTables(ctx context.Context, tables [][]string) (map[string][]string, error) {
	encoded, err := json.Marshal(tables)
	if err != nil {
		return nil, err
	}

	m.logger.Info("submit tables (East, South, West, North)", "tables", string(encoded))
	status, body, results, err := m.startGames(ctx, tables)
	m.logger.Info("start games", "request", "POST "+m.tournamentPath()+"/games", "status", status, "body", string(body))
	if err != nil {
		return nil, err
	}

	if status != http.StatusOK {
		return nil, errLogged
	}

	if len(results) != len(tables) || slices.ContainsFunc(results, func(r startResult) bool { return r.GameID == "" }) {
		m.logger.Error("a table did not start")
		return nil, errLogged
	}

	submitted := map[string][]string{}
	for i, result := range results {
		submitted[result.GameID] = tables[i]
	}

	return submitted, nil
}

func (m manager) followGames(ctx context.Context, submitted map[string][]string) error {
	ctx, cancel := context.WithTimeoutCause(ctx, gamesTimeout, errors.New("games not ended in time"))
	defer cancel()

	started := map[string]bool{}
	ended := map[string]bool{}
	for len(ended) < len(submitted) {
		event, err := m.receiveEvent(ctx)
		if err != nil {
			return deadlineCause(ctx, err)
		}

		table, isSubmitted := submitted[event.GameID]
		switch {
		case event.Type == "game_started":
			started[event.GameID] = m.checkStarted(event, table)
		case event.Type == "game_ended" && isSubmitted:
			ended[event.GameID] = event.EndReason == completedEndReason && m.checkSeating(event, table)
		}
	}

	encoded, err := json.Marshal(ended)
	if err != nil {
		return err
	}

	m.logger.Info("games ended completed and seated in submitted turn order", "games", string(encoded))
	for _, gameID := range slices.Sorted(maps.Keys(submitted)) {
		if !started[gameID] || !ended[gameID] {
			return errLogged
		}
	}

	return nil
}

func (m manager) checkStarted(event tournamentEvent, table []string) bool {
	if !slices.Equal(event.Players, table) {
		m.logger.Error("game started with other players or order", "game", event.GameID,
			"started", event.Players, "submitted", table)
		return false
	}

	m.logger.Info("game started with the submitted table", "game", event.GameID, "players", event.Players)
	return true
}

func (m manager) checkSeating(event tournamentEvent, table []string) bool {
	seats := map[string]int{}
	for _, entry := range event.Result {
		seats[entry.Name] = entry.Seat
	}

	expected := map[string]int{}
	for wind, name := range table {
		expected[name] = (seats[table[0]] + wind) % tableSize
	}

	if _, eastSeated := seats[table[0]]; !eastSeated || !maps.Equal(seats, expected) {
		m.logger.Error("game seated out of the submitted turn order", "game", event.GameID,
			"seats", seats, "expected", expected)
		return false
	}

	m.logger.Info("game seated in submitted turn order", "game", event.GameID, "seats", seats)
	return true
}
