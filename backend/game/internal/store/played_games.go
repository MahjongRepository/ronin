package store

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"time"

	"github.com/MahjongRepository/ronin/backend/internal/achievements"
	"github.com/MahjongRepository/ronin/backend/internal/gametime"
	"github.com/MahjongRepository/ronin/backend/internal/playerstats"
)

// GameStart is what a game's row records from its start on.
type GameStart struct {
	GameID        string
	StartedAt     time.Time
	GameType      string
	Timer         Timer
	Seats         []Player
	Ranked        bool
	BotBinaryHash string
}

type Timer struct {
	Turbo          bool    `json:"turbo"`
	TurnSeconds    float64 `json:"turn_seconds"`
	MaxBankSeconds float64 `json:"max_bank_seconds"`
}

// Player is the one who sits at a seat; an AI seat has no UserID.
type Player struct {
	Name   string
	UserID string
}

// Placement is one seat's place at a completed game's end; Place counts from 1, shared by tied
// seats where the ruleset splits ties, and FinalScore is in tenths of a point.
type Placement struct {
	Seat       int
	Place      int
	Score      int
	FinalScore int
}

type StandIn string

const (
	StandInAbsent StandIn = "absent"
	StandInLeft   StandIn = "left"
)

type Result struct {
	RoundsPlayed   int
	Placements     []Placement
	SeatStats      []playerstats.Stats
	Achievements   []achievements.Game
	StandInsBySeat map[int]StandIn
}

type Recorded struct {
	Unlocked      SeatUnlocks
	SettledBySeat map[int]Settled
}

type endReason string

const (
	endCompleted endReason = "completed"
	endAbandoned endReason = "abandoned"
	endError     endReason = "error"
)

var ErrUnknownSeat = errors.New("placement seat has no player at the game's start")

var ErrGameRecorded = errors.New("game already recorded")

const (
	insertStartSQL = "INSERT INTO played_games (id, started_at, ended_at, end_reason, data) VALUES (?, ?, ?, ?, ?) " +
		"ON CONFLICT (id) DO NOTHING"
	upsertFinishSQL = "INSERT INTO played_games (id, started_at, ended_at, end_reason, data) VALUES (?, ?, ?, ?, ?) " +
		"ON CONFLICT (id) DO UPDATE SET " +
		"ended_at = excluded.ended_at, end_reason = excluded.end_reason, data = excluded.data " +
		"WHERE played_games.ended_at IS NULL"
	selectUnfinishedSQL       = "SELECT id, data FROM played_games WHERE ended_at IS NULL ORDER BY id"
	closeUnfinishedSQL        = "UPDATE played_games SET ended_at = ?, end_reason = ?, data = ? WHERE id = ?"
	closeUnfinishedColumnsSQL = "UPDATE played_games SET ended_at = ?, end_reason = ? WHERE id = ?"
)

const FinalScoreUnit = "tenths"

type playedGameJSON struct {
	GameID         string         `json:"game_id"`
	StartedAt      string         `json:"started_at"`
	EndedAt        *string        `json:"ended_at"`
	EndReason      *endReason     `json:"end_reason"`
	GameType       string         `json:"game_type"`
	Timer          Timer          `json:"timer,omitzero"`
	Ranked         bool           `json:"ranked,omitempty"`
	BotBinaryHash  string         `json:"bot_binary_hash,omitempty"`
	RoundsPlayed   *int           `json:"num_rounds_played"`
	Standings      []standingJSON `json:"standings"`
	FinalScoreUnit string         `json:"final_score_unit,omitempty"`
}

type standingJSON struct {
	Name       string       `json:"name"`
	Seat       int          `json:"seat"`
	UserID     string       `json:"user_id"`
	Score      *int         `json:"score"`
	FinalScore *int         `json:"final_score"`
	Place      *int         `json:"place,omitempty"`
	Rank       *settledJSON `json:"rank,omitempty"`
	StandIn    StandIn      `json:"stand_in,omitempty"`
}

type settledJSON struct {
	Before       string `json:"before"`
	PointsBefore int    `json:"points_before"`
	After        string `json:"after"`
	PointsAfter  int    `json:"points_after"`
}

type finish struct {
	endedAt time.Time
	reason  endReason
}

// RecordStart inserts a game's row as it starts, its standings the players in seat order, and so
// claims the game id. A game already recorded keeps its row, and the start returns ErrGameRecorded.
func (db *DB) RecordStart(ctx context.Context, start GameStart) error {
	data, err := playedGameData(start, nil, nil, seatOrderStandings(start))
	if err != nil {
		return err
	}

	written, err := db.writeRow(ctx, insertStartSQL, start, nil, data)
	if err != nil {
		return err
	}
	if !written {
		return fmt.Errorf("record game %s: %w", start.GameID, ErrGameRecorded)
	}

	return nil
}

// RecordCompleted finishes a completed game's row, its standings the result's placements with
// each seat's player from the start. It returns ErrUnknownSeat for a placement of no seated player.
func (db *DB) RecordCompleted(
	ctx context.Context, start GameStart, endedAt time.Time, result Result,
) (recorded Recorded, err error) {
	err = db.conn.Write(ctx, func(tx *sql.Tx) error {
		var writeErr error
		recorded, writeErr = db.recordCompleted(ctx, tx, start, finish{endedAt: endedAt, reason: endCompleted}, result)
		return writeErr
	})
	if err != nil {
		return Recorded{}, fmt.Errorf("record game %s: %w", start.GameID, err)
	}

	return recorded, nil
}

func (db *DB) recordCompleted(
	ctx context.Context, tx *sql.Tx, start GameStart, end finish, result Result,
) (Recorded, error) {
	var settled map[int]Settled
	var ranksAfter map[int]playerRank
	var err error
	if start.Ranked {
		settled, ranksAfter, err = settleRanks(ctx, tx, start, result.Placements)
		if err != nil {
			return Recorded{}, fmt.Errorf("settle its ranks: %w", err)
		}
	}

	standings, err := placedStandings(start, result, settled)
	if err != nil {
		return Recorded{}, err
	}

	data, err := playedGameData(start, &end, new(result.RoundsPlayed), standings)
	if err != nil {
		return Recorded{}, err
	}

	written, err := writeRow(ctx, tx, upsertFinishSQL, start, &end, data)
	if err != nil {
		return Recorded{}, err
	}
	if !written {
		db.warnAlreadyFinished(start.GameID)
		return Recorded{}, nil
	}

	err = writePlayerRanks(ctx, tx, start.Seats, ranksAfter)
	if err != nil {
		return Recorded{}, fmt.Errorf("settle its ranks: %w", err)
	}

	unlocked, err := db.addPlayerTotals(ctx, tx, start, end.endedAt, result)
	if err != nil {
		return Recorded{}, fmt.Errorf("record its player totals: %w", err)
	}

	return Recorded{Unlocked: unlocked, SettledBySeat: settled}, nil
}

func placedStandings(start GameStart, result Result, settled map[int]Settled) ([]standingJSON, error) {
	standings := make([]standingJSON, 0, len(result.Placements))
	for _, p := range result.Placements {
		if p.Seat < 0 || p.Seat >= len(start.Seats) {
			return nil, fmt.Errorf("seat %d: %w", p.Seat, ErrUnknownSeat)
		}

		player := start.Seats[p.Seat]
		standing := standingJSON{
			Name:       player.Name,
			Seat:       p.Seat,
			UserID:     player.UserID,
			Place:      new(p.Place),
			Score:      new(p.Score),
			FinalScore: new(p.FinalScore),
			StandIn:    result.StandInsBySeat[p.Seat],
		}
		if rank, isSettled := settled[p.Seat]; isSettled {
			after := rank.Outcome.After
			standing.Rank = &settledJSON{
				Before: rank.Before.Rank.Code(), PointsBefore: rank.Before.Points,
				After: after.Rank.Code(), PointsAfter: after.Points,
			}
		}

		standings = append(standings, standing)
	}

	return standings, nil
}

func (db *DB) RecordAbandoned(ctx context.Context, start GameStart, endedAt time.Time) error {
	return db.recordFinish(ctx, start, finish{endedAt: endedAt, reason: endAbandoned}, nil, seatOrderStandings(start))
}

// RecordFailed finishes the row of a game ended by a server fault, its standings kept in seat order
// without scores.
func (db *DB) RecordFailed(ctx context.Context, start GameStart, endedAt time.Time) error {
	return db.recordFinish(ctx, start, finish{endedAt: endedAt, reason: endError}, nil, seatOrderStandings(start))
}

func (db *DB) UnfinishedGames(ctx context.Context) (gameIDs []string, err error) {
	rows, err := storedRows(ctx, db.conn, selectUnfinishedSQL)
	if err != nil {
		return nil, fmt.Errorf("read unfinished games: %w", err)
	}

	for _, row := range rows {
		gameIDs = append(gameIDs, row.id)
	}

	return gameIDs, nil
}

func (db *DB) CloseUnfinished(ctx context.Context, endedAt time.Time, except []string) (closed int, err error) {
	err = db.conn.Write(ctx, func(tx *sql.Tx) error {
		rows, readErr := storedRows(ctx, tx, selectUnfinishedSQL)
		if readErr != nil {
			return readErr
		}

		for _, row := range rows {
			if slices.Contains(except, row.id) {
				continue
			}

			closeErr := db.closeUnfinished(ctx, tx, row, endedAt)
			if closeErr != nil {
				return fmt.Errorf("game %s: %w", row.id, closeErr)
			}

			closed++
		}

		return nil
	})
	if err != nil {
		return 0, fmt.Errorf("close unfinished games: %w", err)
	}

	return closed, nil
}

func (db *DB) closeUnfinished(ctx context.Context, tx *sql.Tx, row storedRow, endedAt time.Time) error {
	end := finish{endedAt: endedAt, reason: endError}
	data, err := finishedData(row.data, end)
	if err != nil {
		db.logger.Warn("unfinished game holds unreadable data, closing only its end columns",
			"game_id", row.id, "error", err)
		_, err = tx.ExecContext(ctx, closeUnfinishedColumnsSQL, gametime.Column(end.endedAt), string(end.reason), row.id)
		return err
	}

	_, err = tx.ExecContext(ctx, closeUnfinishedSQL, gametime.Column(end.endedAt), string(end.reason), data, row.id)
	return err
}

func finishedData(data string, end finish) (string, error) {
	game, err := decodeGame(data)
	if err != nil {
		return "", err
	}

	game.EndedAt, game.EndReason, game.FinalScoreUnit = new(gametime.JSON(end.endedAt)), &end.reason, FinalScoreUnit
	return encodeGame(game)
}

func (db *DB) recordFinish(
	ctx context.Context, start GameStart, end finish, roundsPlayed *int, standings []standingJSON,
) error {
	data, err := playedGameData(start, &end, roundsPlayed, standings)
	if err != nil {
		return err
	}

	written, err := db.writeRow(ctx, upsertFinishSQL, start, &end, data)
	if err != nil {
		return err
	}
	if !written {
		db.warnAlreadyFinished(start.GameID)
	}

	return nil
}

func (db *DB) warnAlreadyFinished(gameID string) {
	db.logger.Warn("game already finished, keeping its first finish", "game_id", gameID)
}

func (db *DB) writeRow(
	ctx context.Context, query string, start GameStart, end *finish, data string,
) (written bool, err error) {
	err = db.conn.Write(ctx, func(tx *sql.Tx) error {
		var writeErr error
		written, writeErr = writeRow(ctx, tx, query, start, end, data)
		return writeErr
	})
	if err != nil {
		return false, fmt.Errorf("record game %s: %w", start.GameID, err)
	}

	return written, nil
}

func writeRow(
	ctx context.Context, tx *sql.Tx, query string, start GameStart, end *finish, data string,
) (bool, error) {
	var endedAt, reason any
	if end != nil {
		endedAt, reason = gametime.Column(end.endedAt), string(end.reason)
	}

	result, err := tx.ExecContext(ctx, query, start.GameID, gametime.Column(start.StartedAt), endedAt, reason, data)
	if err != nil {
		return false, err
	}

	written, err := result.RowsAffected()
	return written > 0, err
}

func seatOrderStandings(start GameStart) []standingJSON {
	standings := make([]standingJSON, 0, len(start.Seats))
	for seat, player := range start.Seats {
		standings = append(standings, standingJSON{Name: player.Name, Seat: seat, UserID: player.UserID})
	}

	return standings
}

func playedGameData(start GameStart, end *finish, roundsPlayed *int, standings []standingJSON) (string, error) {
	game := playedGameJSON{
		GameID:         start.GameID,
		StartedAt:      gametime.JSON(start.StartedAt),
		GameType:       start.GameType,
		Timer:          start.Timer,
		Ranked:         start.Ranked,
		BotBinaryHash:  start.BotBinaryHash,
		RoundsPlayed:   roundsPlayed,
		Standings:      standings,
		FinalScoreUnit: FinalScoreUnit,
	}

	if end != nil {
		game.EndedAt, game.EndReason = new(gametime.JSON(end.endedAt)), &end.reason
	}

	return encodeGame(game)
}

func encodeGame(game playedGameJSON) (string, error) {
	var data bytes.Buffer
	encoder := json.NewEncoder(&data)
	encoder.SetEscapeHTML(false)

	err := encoder.Encode(game)
	if err != nil {
		return "", fmt.Errorf("encode game %s: %w", game.GameID, err)
	}

	return string(bytes.TrimSuffix(data.Bytes(), []byte("\n"))), nil
}
