package store

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"github.com/MahjongRepository/ronin/backend/internal/achievements"
	"github.com/MahjongRepository/ronin/backend/internal/playerstats"
)

// GameStart is what a game's row records from its start on.
type GameStart struct {
	GameID    string
	StartedAt time.Time
	GameType  string
	Timer     Timer
	Seats     []Player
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

type Result struct {
	RoundsPlayed int
	Placements   []Placement
	SeatStats    []playerstats.Stats
	Achievements []achievements.Game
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
	closeUnfinishedSQL        = "UPDATE played_games SET ended_at = ?, end_reason = ?, data = ? WHERE id = ? AND ended_at IS NULL"
	closeUnfinishedColumnsSQL = "UPDATE played_games SET ended_at = ?, end_reason = ? WHERE id = ? AND ended_at IS NULL"
)

const FinalScoreUnit = "tenths"

type playedGameJSON struct {
	GameID         string         `json:"game_id"`
	StartedAt      string         `json:"started_at"`
	EndedAt        *string        `json:"ended_at"`
	EndReason      *endReason     `json:"end_reason"`
	GameType       string         `json:"game_type"`
	Timer          Timer          `json:"timer,omitzero"`
	RoundsPlayed   *int           `json:"num_rounds_played"`
	Standings      []standingJSON `json:"standings"`
	FinalScoreUnit string         `json:"final_score_unit,omitempty"`
}

type standingJSON struct {
	Name       string `json:"name"`
	Seat       int    `json:"seat"`
	UserID     string `json:"user_id"`
	Score      *int   `json:"score"`
	FinalScore *int   `json:"final_score"`
	Place      *int   `json:"place,omitempty"`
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

	written, err := writeRow(ctx, db.conn, insertStartSQL, start, nil, data)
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
) (SeatUnlocks, error) {
	standings := make([]standingJSON, 0, len(result.Placements))
	for _, p := range result.Placements {
		if p.Seat < 0 || p.Seat >= len(start.Seats) {
			return nil, fmt.Errorf("record game %s: seat %d: %w", start.GameID, p.Seat, ErrUnknownSeat)
		}

		player := start.Seats[p.Seat]
		standings = append(standings, standingJSON{
			Name:       player.Name,
			Seat:       p.Seat,
			UserID:     player.UserID,
			Place:      new(p.Place),
			Score:      new(p.Score),
			FinalScore: new(p.FinalScore),
		})
	}

	end := finish{endedAt: endedAt, reason: endCompleted}
	data, err := playedGameData(start, &end, new(result.RoundsPlayed), standings)
	if err != nil {
		return nil, err
	}

	return db.recordCompleted(ctx, start, end, data, result)
}

func (db *DB) recordCompleted(
	ctx context.Context, start GameStart, end finish, data string, result Result,
) (unlocked SeatUnlocks, err error) {
	tx, err := db.conn.BeginTx(ctx, nil)
	if err != nil {
		return nil, fmt.Errorf("record game %s: %w", start.GameID, err)
	}

	committed := false
	defer func() {
		if !committed {
			err = errors.Join(err, ignoreDone(tx.Rollback()))
		}
	}()

	written, err := writeRow(ctx, tx, upsertFinishSQL, start, &end, data)
	if err != nil {
		return nil, err
	}
	if !written {
		db.warnAlreadyFinished(start.GameID)
		return nil, nil
	}

	unlocked, err = db.addPlayerTotals(ctx, tx, start, result)
	if err != nil {
		return nil, fmt.Errorf("record player totals of game %s: %w", start.GameID, err)
	}

	err = tx.Commit()
	if err != nil {
		return nil, fmt.Errorf("record game %s: %w", start.GameID, err)
	}

	committed = true

	return unlocked, nil
}

// RecordAbandoned finishes the row of a game nobody connected stayed in, its standings kept in seat
// order without scores.
func (db *DB) RecordAbandoned(ctx context.Context, start GameStart, endedAt time.Time) error {
	return db.recordFinish(ctx, start, finish{endedAt: endedAt, reason: endAbandoned}, nil, seatOrderStandings(start))
}

// RecordFailed finishes the row of a game ended by a server fault, its standings kept in seat order
// without scores.
func (db *DB) RecordFailed(ctx context.Context, start GameStart, endedAt time.Time) error {
	return db.recordFinish(ctx, start, finish{endedAt: endedAt, reason: endError}, nil, seatOrderStandings(start))
}

func (db *DB) CloseUnfinished(ctx context.Context, endedAt time.Time) (int, error) {
	rows, err := storedRows(ctx, db.conn, selectUnfinishedSQL)
	if err != nil {
		return 0, fmt.Errorf("close unfinished games: %w", err)
	}

	closed := 0
	for _, row := range rows {
		written, closeErr := db.closeUnfinished(ctx, row, endedAt)
		if closeErr != nil {
			return closed, closeErr
		}

		if written {
			closed++
		}
	}

	return closed, nil
}

func (db *DB) closeUnfinished(ctx context.Context, row storedRow, endedAt time.Time) (bool, error) {
	end := finish{endedAt: endedAt, reason: endError}
	data, solo, err := finishedData(row.data, end)

	var result sql.Result

	switch {
	case solo:
		result, err = db.conn.ExecContext(ctx, deleteUnfinishedSQL, row.id)
	case err != nil:
		db.logger.Warn("unfinished game holds unreadable data, closing only its end columns",
			"game_id", row.id, "error", err)
		result, err = db.conn.ExecContext(ctx, closeUnfinishedColumnsSQL,
			columnTime(end.endedAt), string(end.reason), row.id)
	default:
		result, err = db.conn.ExecContext(ctx, closeUnfinishedSQL,
			columnTime(end.endedAt), string(end.reason), data, row.id)
	}

	if err != nil {
		return false, fmt.Errorf("close unfinished game %s: %w", row.id, err)
	}

	written, err := result.RowsAffected()
	if err != nil {
		return false, fmt.Errorf("close unfinished game %s: %w", row.id, err)
	}

	return written > 0, nil
}

func finishedData(data string, end finish) (finished string, solo bool, err error) {
	game, err := decodeGame(data)
	if err != nil {
		return "", false, err
	}

	if isSolo(game) {
		return "", true, nil
	}

	game.EndedAt, game.EndReason, game.FinalScoreUnit = new(jsonTime(end.endedAt)), &end.reason, FinalScoreUnit
	finished, err = encodeGame(game)
	return finished, false, err
}

func (db *DB) recordFinish(
	ctx context.Context, start GameStart, end finish, roundsPlayed *int, standings []standingJSON,
) error {
	data, err := playedGameData(start, &end, roundsPlayed, standings)
	if err != nil {
		return err
	}

	written, err := writeRow(ctx, db.conn, upsertFinishSQL, start, &end, data)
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

type rowExecer interface {
	ExecContext(ctx context.Context, query string, args ...any) (sql.Result, error)
}

func writeRow(
	ctx context.Context, ex rowExecer, query string, start GameStart, end *finish, data string,
) (bool, error) {
	var endedAt, reason any
	if end != nil {
		endedAt, reason = columnTime(end.endedAt), string(end.reason)
	}

	result, err := ex.ExecContext(ctx, query, start.GameID, columnTime(start.StartedAt), endedAt, reason, data)
	if err != nil {
		return false, fmt.Errorf("record game %s: %w", start.GameID, err)
	}

	written, err := result.RowsAffected()
	if err != nil {
		return false, fmt.Errorf("record game %s: %w", start.GameID, err)
	}

	return written > 0, nil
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
		StartedAt:      jsonTime(start.StartedAt),
		GameType:       start.GameType,
		Timer:          start.Timer,
		RoundsPlayed:   roundsPlayed,
		Standings:      standings,
		FinalScoreUnit: FinalScoreUnit,
	}

	if end != nil {
		game.EndedAt, game.EndReason = new(jsonTime(end.endedAt)), &end.reason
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

func columnTime(t time.Time) string {
	return isoformat(t, "+00:00")
}

func jsonTime(t time.Time) string {
	return isoformat(t, "Z")
}

func isoformat(t time.Time, utcSuffix string) string {
	utc := t.UTC()
	layout := "2006-01-02T15:04:05"
	if utc.Nanosecond()/int(time.Microsecond) != 0 {
		layout += ".000000"
	}

	return utc.Format(layout) + utcSuffix
}
