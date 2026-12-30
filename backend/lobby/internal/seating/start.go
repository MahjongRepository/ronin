package seating

import (
	"context"
	"crypto/rand"
	"encoding/base64"
	"errors"
	"log/slog"
	"net/http"
	"slices"
	"strconv"
	"uuid"

	"github.com/MahjongRepository/ronin/backend/lobby/internal/account"
	"github.com/MahjongRepository/ronin/backend/lobby/internal/db"
	"github.com/MahjongRepository/ronin/backend/lobby/internal/gameserver"
	"github.com/MahjongRepository/ronin/backend/lobby/internal/socket"
)

const (
	gameServerUnavailable = "game_server_unavailable"
	gameServerFull        = "game_server_full"
	gameServerError       = "game_server_error"
	playerInGame          = "player_in_game"
	internalError         = "internal_error"

	botNamePrefix = "ai-"

	ticketBytes = 32
)

// StartError is a game start that failed before the game server confirmed the game; Reason is the
// fixed code the players are told.
type StartError struct {
	Reason string
}

func (e *StartError) Error() string {
	return "game start failed: " + e.Reason
}

type StartOptions struct {
	Mode       gameserver.Mode
	Bots       []BotLevel
	BotWinds   []int
	FixedSeats bool
	TestPlay   bool
	Ranked     bool
	Table      *TableSettings
	Record     func(ctx context.Context, created StartedGame) error

	standby []idleBot
}

// StartedGame is a game the game server confirmed; BotNames follow the order of StartOptions.Bots.
type StartedGame struct {
	ID       string
	BotNames []string
	handoffs []gameserver.Handoff
}

// StartGame creates a game for the players under a fresh id and tickets and sends each game_starting and a 1000
// close; any outcome invalidates their open joins first, and a failure is a *StartError.
func (s *Seating) StartGame(ctx context.Context, players []*socket.Conn, options StartOptions) (StartedGame, error) {
	principals := make([]*account.Principal, len(players))
	for i, p := range players {
		principals[i] = p.Principal
	}

	started, err := s.createGame(ctx, principals, options)
	if err != nil {
		return StartedGame{}, err
	}

	for i, p := range players {
		s.sockets.TakePlace(p.Principal.UserID, p.PageID)
		handOff(p, started.handoffs[i])
	}

	return started, nil
}

func (s *Seating) createGame(
	ctx context.Context, players []*account.Principal, options StartOptions,
) (StartedGame, error) {
	gameID := uuid.New().String()
	seated := slices.Clone(players)
	for _, bot := range options.standby {
		seated = append(seated, bot.conn.Principal)
	}

	userIDs := make([]string, len(seated))
	usernames := make([]string, len(seated))
	for i, p := range seated {
		userIDs[i], usernames[i] = p.UserID, p.Username
	}

	log := s.log.With("game_id", gameID)
	log.Info("game transition starting", "players", usernames, "server_bots", options.Bots)
	characters, err := account.Characters(ctx, s.db, userIDs[:len(players)])
	if err != nil {
		s.handToGame(userIDs)
		log.Error("read the players' characters", "error", err)
		return StartedGame{}, &StartError{Reason: internalError}
	}

	for _, bot := range options.standby {
		characters[bot.conn.Principal.UserID] = randomCharacter()
	}

	game := gameserver.NewGame{
		GameID: gameID, Mode: options.Mode, Bots: options.Bots,
		BotWinds: options.BotWinds, FixedSeats: options.FixedSeats, TestPlay: options.TestPlay,
		Ranked: options.Ranked,
	}
	if options.Table != nil {
		options.Table.applyTo(&game)
	}

	playerNames := usernames[:len(players)]
	names := slices.Concat(playerNames, levelNames(options.standby, playerNames))
	for i, p := range seated {
		entry := gameserver.NewGamePlayer{Name: names[i], UserID: p.UserID, GameTicket: newTicket()}
		if characterID, ok := characters[p.UserID]; ok {
			entry.Character = &characterID
		}

		game.Players = append(game.Players, entry)
	}

	botNames, err := s.gameServer.CreateGame(ctx, game)
	s.handToGame(userIDs)
	if err != nil {
		return StartedGame{}, s.startFailed(ctx, log, gameID, err)
	}

	created := StartedGame{ID: gameID, BotNames: botNames}
	if options.Record != nil {
		err = options.Record(ctx, created)
		if err != nil {
			log.Error("record the game, withdrawing it", "error", err)
			s.gameServer.WithdrawGame(ctx, gameID)
			return StartedGame{}, &StartError{Reason: startFailureReason(err)}
		}
	}

	s.takeOutOfRankedQueues(userIDs)

	handoffs := make([]gameserver.Handoff, len(seated))
	for i, p := range game.Players {
		seat := gameserver.Seat{GameID: gameID, GameTicket: p.GameTicket}
		handoffs[i] = seat.Handoff(s.cfg.GameServerWSURL, s.cfg.GameClientURL)
	}

	for i, bot := range options.standby {
		handOff(bot.conn, handoffs[len(players)+i])
	}

	log.Info("game transition complete")
	created.handoffs = handoffs[:len(players)]
	return created, nil
}

func levelNames(bots []idleBot, taken []string) []string {
	names := make([]string, len(bots))
	used := map[BotLevel]int{}
	for i, bot := range bots {
		for names[i] == "" || slices.Contains(taken, names[i]) {
			used[bot.level]++
			names[i] = botNamePrefix + string(bot.level) + "-" + strconv.Itoa(used[bot.level])
		}
	}

	return names
}

func startFailureReason(err error) string {
	if startErr, ok := errors.AsType[*StartError](err); ok {
		return startErr.Reason
	}

	return internalError
}

func (s *Seating) startFailed(ctx context.Context, log *slog.Logger, gameID string, err error) error {
	refused, isRefusal := errors.AsType[*gameserver.RefusedError](err)
	switch {
	case isRefusal:
		log.Error("game server refused the game", "status", refused.Status, "error", refused.Code)
		if refused.Status == http.StatusUnprocessableEntity {
			s.forgetServerBots()
			wake(s.pollGames)
		}

		return &StartError{Reason: refusalReason(refused.Status)}
	case errors.Is(err, gameserver.ErrSecretRefused):
		log.Error("create the game", "error", err)
		return &StartError{Reason: gameServerUnavailable}
	}

	log.Error("create the game, withdrawing it", "error", err)
	s.gameServer.WithdrawGame(ctx, gameID)
	return &StartError{Reason: gameServerUnavailable}
}

func refusalReason(status int) string {
	switch status {
	case http.StatusConflict:
		return playerInGame
	case http.StatusServiceUnavailable:
		return gameServerFull
	case http.StatusUnprocessableEntity:
		return botsUnavailable
	default:
		return gameServerError
	}
}

func (s *Seating) maintenanceRefusal(ctx context.Context) string {
	maintenance, err := db.MaintenanceMode(ctx, s.db)
	switch {
	case err != nil:
		s.log.Error("read maintenance mode", "error", err)
		return internalError
	case maintenance:
		return maintenanceMode
	default:
		return ""
	}
}

func newTicket() string {
	raw := make([]byte, ticketBytes)
	_, _ = rand.Read(raw)
	return base64.RawURLEncoding.EncodeToString(raw)
}
