package tournament

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"time"
	"uuid"

	"github.com/MahjongRepository/ronin/backend/internal/database"
	"github.com/MahjongRepository/ronin/backend/lobby/internal/gameserver"
	"github.com/MahjongRepository/ronin/backend/lobby/internal/seating"
)

type tournamentSettings struct {
	Name           string                `json:"name"`
	PlayersCanChat bool                  `json:"players_can_chat"`
	StartsAt       startTime             `json:"starts_at"`
	Description    description           `json:"description"`
	Table          seating.TableSettings `json:"table"`
}

// differsBeyondDescription leaves the description out: it is saved one language at a time, each save an update.
func (s tournamentSettings) differsBeyondDescription(other tournamentSettings) bool {
	other.Description = s.Description
	return s != other
}

type settingsChange struct {
	Name           *string              `json:"name"`
	PlayersCanChat *bool                `json:"players_can_chat"`
	StartsAt       startChange          `json:"starts_at"`
	Description    *descriptionChange   `json:"description"`
	Table          *seating.TableChange `json:"table"`
}

func (c settingsChange) mergedOnto(settings tournamentSettings) tournamentSettings {
	if c.Name != nil {
		settings.Name = *c.Name
	}

	if c.PlayersCanChat != nil {
		settings.PlayersCanChat = *c.PlayersCanChat
	}

	if c.StartsAt.isGiven {
		settings.StartsAt = c.StartsAt.startTime
	}

	if c.Description != nil {
		settings.Description = c.Description.mergedOnto(settings.Description)
	}

	if c.Table != nil {
		settings.Table = c.Table.MergedOnto(settings.Table)
	}

	return settings
}

type tournament struct {
	tournamentSettings
	ID          string
	OwnerUserID string
	CreatedAt   float64
	FinishedAt  *float64
}

type resultEntry struct {
	Name       string `json:"name"`
	Seat       int    `json:"seat"`
	Score      *int   `json:"score"`
	FinalScore *int   `json:"final_score"`
	Place      *int   `json:"place"`
}

type standing struct {
	resultEntry
	UserID string `json:"user_id"`
}

type game struct {
	GameID       string                `json:"game_id"`
	TournamentID string                `json:"-"`
	Table        seating.TableSettings `json:"-"`
	Players      []string              `json:"players"`
	CreatedAt    float64               `json:"created_at"`
	EndedAt      *float64              `json:"ended_at"`
	EndReason    *string               `json:"end_reason"`
	Result       []standing            `json:"result"`
}

func (g game) gameType() string {
	return gameserver.FourPlayer.GameType(g.Table.Length)
}

type gameCounts struct {
	Playing  int `json:"playing"`
	Finished int `json:"finished"`
}

type gameEnd struct {
	EndedAt   float64
	EndReason string
	Standings []standing
}

const selectGameColumns = "SELECT game_id, tournament_id, table_settings, players, created_at, ended_at, end_reason, result " +
	"FROM tournament_games "

// Create stores a new tournament the user owns and answers its id; the name is stored as given.
func Create(ctx context.Context, conn *database.DB, ownerUserID, name string) (string, error) {
	return create(ctx, conn, ownerUserID, name, startTime{})
}

func create(ctx context.Context, conn *database.DB, ownerUserID, name string, startsAt startTime) (string, error) {
	id := uuid.New().String()
	err := conn.Write(ctx, func(tx *sql.Tx) error {
		_, err := tx.ExecContext(ctx, "INSERT INTO tournaments (id, name, owner_user_id, created_at, players_can_chat, starts_at) "+
			"VALUES (?, ?, ?, ?, FALSE, ?)", id, name, ownerUserID, epochSeconds(time.Now()), startsAt)
		return err
	})
	if err != nil {
		return "", fmt.Errorf("create tournament %q: %w", name, err)
	}

	return id, nil
}

func findTournament(ctx context.Context, conn *database.DB, id string) (*tournament, error) {
	var t tournament
	err := conn.QueryRowContext(ctx, "SELECT id, name, owner_user_id, created_at, finished_at, players_can_chat, starts_at, description, "+
		"table_settings FROM tournaments WHERE id = ?", id).
		Scan(&t.ID, &t.Name, &t.OwnerUserID, &t.CreatedAt, &t.FinishedAt, &t.PlayersCanChat, &t.StartsAt, &t.Description, &t.Table)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}

	if err != nil {
		return nil, fmt.Errorf("read tournament %s: %w", id, err)
	}

	return &t, nil
}

func listTournaments(ctx context.Context, conn *database.DB) ([]tournament, error) {
	rows, err := conn.QueryContext(ctx,
		"SELECT id, name, owner_user_id, created_at, finished_at, starts_at FROM tournaments ORDER BY created_at DESC, rowid DESC")
	if err != nil {
		return nil, fmt.Errorf("list tournaments: %w", err)
	}
	defer func() { _ = rows.Close() }()

	var tournaments []tournament
	for rows.Next() {
		var t tournament
		if err = rows.Scan(&t.ID, &t.Name, &t.OwnerUserID, &t.CreatedAt, &t.FinishedAt, &t.StartsAt); err != nil {
			return nil, fmt.Errorf("read a tournament: %w", err)
		}

		tournaments = append(tournaments, t)
	}

	return tournaments, rows.Err()
}

func countGames(ctx context.Context, conn *database.DB) (map[string]gameCounts, error) {
	rows, err := conn.QueryContext(ctx, "SELECT tournament_id, SUM(ended_at IS NULL), SUM(ended_at IS NOT NULL) "+
		"FROM tournament_games GROUP BY tournament_id")
	if err != nil {
		return nil, fmt.Errorf("count tournament games: %w", err)
	}
	defer func() { _ = rows.Close() }()

	counts := map[string]gameCounts{}
	for rows.Next() {
		var id string
		var c gameCounts
		if err = rows.Scan(&id, &c.Playing, &c.Finished); err != nil {
			return nil, fmt.Errorf("read tournament game counts: %w", err)
		}

		counts[id] = c
	}

	return counts, rows.Err()
}

type settingsUpdate struct{ before, after tournamentSettings }

func changeSettings(ctx context.Context, conn *database.DB, id string, change settingsChange) (*settingsUpdate, error) {
	var saved *settingsUpdate
	err := conn.Write(ctx, func(tx *sql.Tx) error {
		var settings tournamentSettings
		err := tx.QueryRowContext(ctx, "SELECT name, players_can_chat, starts_at, description, table_settings "+
			"FROM tournaments WHERE id = ?", id).
			Scan(&settings.Name, &settings.PlayersCanChat, &settings.StartsAt, &settings.Description, &settings.Table)
		if errors.Is(err, sql.ErrNoRows) {
			return nil
		}

		if err != nil {
			return err
		}

		merged := change.mergedOnto(settings)
		saved = &settingsUpdate{before: settings, after: merged}
		_, err = tx.ExecContext(ctx, "UPDATE tournaments SET name = ?, players_can_chat = ?, starts_at = ?, description = ?, "+
			"table_settings = ? WHERE id = ?",
			merged.Name, merged.PlayersCanChat, merged.StartsAt, merged.Description, merged.Table, id)
		return err
	})
	if err != nil {
		return nil, fmt.Errorf("change the settings of tournament %s: %w", id, err)
	}

	return saved, nil
}

func finishTournament(ctx context.Context, conn *database.DB, id string, finishedAt float64) (bool, error) {
	var finished bool
	err := conn.Write(ctx, func(tx *sql.Tx) error {
		result, err := tx.ExecContext(ctx, "UPDATE tournaments SET finished_at = ? WHERE id = ? AND finished_at IS NULL",
			finishedAt, id)
		if err != nil {
			return err
		}

		changed, err := result.RowsAffected()
		finished = changed > 0
		return err
	})
	return finished, err
}

func deleteTournament(ctx context.Context, conn *database.DB, id string) error {
	return conn.Write(ctx, func(tx *sql.Tx) error {
		for _, query := range [...]string{
			"DELETE FROM tournament_games WHERE tournament_id = ?",
			"DELETE FROM tournament_player_stats WHERE tournament_id = ?",
			"DELETE FROM tournaments WHERE id = ?",
		} {
			_, err := tx.ExecContext(ctx, query, id)
			if err != nil {
				return err
			}
		}

		return nil
	})
}

// addGame fails with a *seating.StartError when the tournament was deleted or finished meanwhile.
func addGame(ctx context.Context, conn *database.DB, g game) error {
	players, err := json.Marshal(g.Players)
	if err != nil {
		return err
	}

	return conn.Write(ctx, func(tx *sql.Tx) error {
		var isFinished bool
		err := tx.QueryRowContext(ctx, "SELECT finished_at IS NOT NULL FROM tournaments WHERE id = ?", g.TournamentID).
			Scan(&isFinished)
		switch {
		case errors.Is(err, sql.ErrNoRows):
			return &seating.StartError{Reason: tournamentNotFound}
		case err != nil:
			return err
		case isFinished:
			return &seating.StartError{Reason: tournamentFinished}
		}

		_, err = tx.ExecContext(ctx, "INSERT INTO tournament_games (game_id, tournament_id, table_settings, players, created_at) "+
			"VALUES (?, ?, ?, ?, ?)", g.GameID, g.TournamentID, g.Table, string(players), g.CreatedAt)
		return err
	})
}

func findGameTournamentID(ctx context.Context, conn *database.DB, gameID string) (string, error) {
	var tournamentID string
	err := conn.QueryRowContext(ctx, "SELECT tournament_id FROM tournament_games WHERE game_id = ?", gameID).Scan(&tournamentID)
	if errors.Is(err, sql.ErrNoRows) {
		return "", nil
	}

	if err != nil {
		return "", fmt.Errorf("read the tournament of game %s: %w", gameID, err)
	}

	return tournamentID, nil
}

func listGames(ctx context.Context, conn *database.DB, tournamentID string) ([]game, error) {
	return queryGames(ctx, conn, selectGameColumns+"WHERE tournament_id = ? ORDER BY created_at, rowid", tournamentID)
}

func listUnfinishedGames(ctx context.Context, conn *database.DB) ([]game, error) {
	return queryGames(ctx, conn, selectGameColumns+"WHERE ended_at IS NULL ORDER BY created_at, rowid")
}

func queryGames(ctx context.Context, conn *database.DB, query string, args ...any) ([]game, error) {
	rows, err := conn.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, fmt.Errorf("list tournament games: %w", err)
	}
	defer func() { _ = rows.Close() }()

	var games []game
	for rows.Next() {
		g, scanErr := scanGame(rows)
		if scanErr != nil {
			return nil, scanErr
		}

		games = append(games, g)
	}

	return games, rows.Err()
}

func scanGame(rows *sql.Rows) (game, error) {
	var g game
	var players string
	var result sql.NullString
	err := rows.Scan(&g.GameID, &g.TournamentID, &g.Table, &players, &g.CreatedAt, &g.EndedAt, &g.EndReason, &result)
	if err != nil {
		return game{}, fmt.Errorf("read a tournament game: %w", err)
	}

	if err = json.Unmarshal([]byte(players), &g.Players); err != nil {
		return game{}, fmt.Errorf("decode the players of game %s: %w", g.GameID, err)
	}

	if result.Valid {
		if err = json.Unmarshal([]byte(result.String), &g.Result); err != nil {
			return game{}, fmt.Errorf("decode the result of game %s: %w", g.GameID, err)
		}
	}

	return g, nil
}

func finishGame(ctx context.Context, conn *database.DB, gameID string, end gameEnd) (bool, error) {
	result, err := json.Marshal(end.Standings)
	if err != nil {
		return false, err
	}

	var finished bool
	err = conn.Write(ctx, func(tx *sql.Tx) error {
		updated, updateErr := tx.ExecContext(ctx, "UPDATE tournament_games SET ended_at = ?, end_reason = ?, result = ? "+
			"WHERE game_id = ? AND ended_at IS NULL", end.EndedAt, end.EndReason, string(result), gameID)
		if updateErr != nil {
			return updateErr
		}

		changed, countErr := updated.RowsAffected()
		finished = changed > 0
		return countErr
	})
	if err != nil {
		return false, fmt.Errorf("finish tournament game %s: %w", gameID, err)
	}

	return finished, nil
}

func findGameEnd(ctx context.Context, conn *database.DB, gameID string) (*gameEnd, error) {
	var end gameEnd
	var data string
	err := conn.QueryRowContext(ctx, "SELECT unixepoch(ended_at, 'subsec'), end_reason, data FROM played_games "+
		"WHERE id = ? AND ended_at IS NOT NULL AND end_reason IS NOT NULL", gameID).Scan(&end.EndedAt, &end.EndReason, &data)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}

	if err != nil {
		return nil, fmt.Errorf("read the end of game %s: %w", gameID, err)
	}

	var played struct {
		Standings []standing `json:"standings"`
	}
	if err = json.Unmarshal([]byte(data), &played); err != nil {
		return nil, fmt.Errorf("decode the end of game %s: %w", gameID, err)
	}

	end.Standings = played.Standings
	return &end, nil
}
