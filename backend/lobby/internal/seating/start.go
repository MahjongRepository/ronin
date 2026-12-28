package seating

import (
	"context"
	"crypto/rand"
	"encoding/base64"
	"errors"
	"log/slog"
	"net/http"
	"uuid"

	"github.com/MahjongRepository/ronin/backend/lobby/internal/account"
	"github.com/MahjongRepository/ronin/backend/lobby/internal/gameserver"
	"github.com/MahjongRepository/ronin/backend/lobby/internal/socket"
)

const (
	gameServerUnavailable = "game_server_unavailable"
	gameServerFull        = "game_server_full"
	gameServerError       = "game_server_error"
	playerInGame          = "player_in_game"
	internalError         = "internal_error"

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
	Mode         gameserver.Mode
	NumAIPlayers int
	Bots         []BotLevel
	FixedSeats   bool
	Table        *TableSettings
}

// StartGame creates a game for the players under a fresh id and tickets, sends each game_starting and a 1000
// close, and answers the id; any outcome invalidates their open joins first, and a failure is a *StartError.
func (s *Seating) StartGame(ctx context.Context, players []*socket.Conn, options StartOptions) (string, error) {
	principals := make([]*account.Principal, len(players))
	for i, p := range players {
		principals[i] = p.Principal
	}

	gameID, handoffs, err := s.createGame(ctx, principals, options)
	if err != nil {
		return "", err
	}

	for i, p := range players {
		handOff(p, handoffs[i])
	}

	return gameID, nil
}

func (s *Seating) createGame(
	ctx context.Context, players []*account.Principal, options StartOptions,
) (string, []gameserver.Handoff, error) {
	gameID := uuid.New().String()
	userIDs := make([]string, len(players))
	usernames := make([]string, len(players))
	for i, p := range players {
		userIDs[i], usernames[i] = p.UserID, p.Username
	}

	log := s.log.With("game_id", gameID)
	log.Info("game transition starting", "players", usernames, "server_bots", options.Bots)
	characters, err := account.Characters(ctx, s.db, userIDs)
	if err != nil {
		s.handToGame(userIDs)
		log.Error("read the players' characters", "error", err)
		return "", nil, &StartError{Reason: internalError}
	}

	game := gameserver.NewGame{
		GameID: gameID, Mode: options.Mode, NumAIPlayers: options.NumAIPlayers, Bots: options.Bots,
		FixedSeats: options.FixedSeats,
	}
	if options.Table != nil {
		options.Table.applyTo(&game)
	}

	for _, p := range players {
		entry := gameserver.NewGamePlayer{Name: p.Username, UserID: p.UserID, GameTicket: newTicket()}
		if character, ok := characters[p.UserID]; ok {
			entry.Character = &character
		}

		game.Players = append(game.Players, entry)
	}

	err = s.gameServer.CreateGame(ctx, game)
	s.handToGame(userIDs)
	if err != nil {
		return "", nil, s.startFailed(ctx, log, gameID, err)
	}

	handoffs := make([]gameserver.Handoff, len(players))
	for i, p := range game.Players {
		seat := gameserver.Seat{GameID: gameID, GameTicket: p.GameTicket}
		handoffs[i] = seat.Handoff(s.cfg.GameServerWSURL, s.cfg.GameClientURL)
	}

	log.Info("game transition complete")
	return gameID, handoffs, nil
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

func newTicket() string {
	raw := make([]byte, ticketBytes)
	_, _ = rand.Read(raw)
	return base64.RawURLEncoding.EncodeToString(raw)
}
