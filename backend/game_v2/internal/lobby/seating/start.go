package seating

import (
	"context"
	"crypto/rand"
	"encoding/base64"
	"errors"
	"log/slog"
	"net/http"
	"uuid"

	"github.com/MahjongRepository/ronin/backend/game_v2/internal/lobby/account"
	"github.com/MahjongRepository/ronin/backend/game_v2/internal/lobby/gameserver"
	"github.com/MahjongRepository/ronin/backend/game_v2/internal/lobby/socket"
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

// StartGame creates a game for the players under a fresh id and tickets, sends each game_starting and a 1000
// close, and answers the id; any outcome invalidates their open joins first, and a failure is a *StartError.
func (s *Seating) StartGame(ctx context.Context, players []*socket.Conn, numAIPlayers int, fixedSeats bool) (string, error) {
	gameID := uuid.New().String()
	userIDs := make([]string, len(players))
	for i, p := range players {
		userIDs[i] = p.Principal.UserID
	}

	log := s.log.With("game_id", gameID)
	log.Info("game transition starting", "players", usernames(players))
	characters, err := account.Characters(ctx, s.db, userIDs)
	if err != nil {
		s.handToGame(userIDs)
		log.Error("read the players' characters", "error", err)
		return "", &StartError{Reason: internalError}
	}

	game := gameserver.NewGame{GameID: gameID, NumAIPlayers: numAIPlayers, FixedSeats: fixedSeats}
	for _, p := range players {
		entry := gameserver.NewGamePlayer{Name: p.Principal.Username, UserID: p.Principal.UserID, GameTicket: newTicket()}
		if character, ok := characters[p.Principal.UserID]; ok {
			entry.Character = &character
		}

		game.Players = append(game.Players, entry)
	}

	err = s.gameServer.CreateGame(ctx, game)
	s.handToGame(userIDs)
	if err != nil {
		return "", s.startFailed(ctx, log, gameID, err)
	}

	for i, p := range players {
		seat := gameserver.Seat{GameID: gameID, GameTicket: game.Players[i].GameTicket}
		handOff(p, seat.Handoff(s.cfg.GameServerWSURL, s.cfg.GameClientURL))
	}

	log.Info("game transition complete")
	return gameID, nil
}

func (s *Seating) startFailed(ctx context.Context, log *slog.Logger, gameID string, err error) error {
	refused, isRefusal := errors.AsType[*gameserver.RefusedError](err)
	switch {
	case isRefusal:
		log.Error("game server refused the game", "status", refused.Status, "error", refused.Code)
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
	default:
		return gameServerError
	}
}

func newTicket() string {
	raw := make([]byte, ticketBytes)
	_, _ = rand.Read(raw)
	return base64.RawURLEncoding.EncodeToString(raw)
}

func usernames(players []*socket.Conn) []string {
	names := make([]string, len(players))
	for i, p := range players {
		names[i] = p.Principal.Username
	}

	return names
}
