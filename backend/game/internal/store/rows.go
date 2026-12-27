package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"strings"
)

var errRowData = errors.New("data is not the played-game JSON this server writes")

type storedRow struct {
	id   string
	data string
}

type rowQuerier interface {
	QueryContext(ctx context.Context, query string, args ...any) (*sql.Rows, error)
}

func storedRows(ctx context.Context, q rowQuerier, query string) (stored []storedRow, err error) {
	rows, err := q.QueryContext(ctx, query)
	if err != nil {
		return nil, err
	}
	defer func() { err = errors.Join(err, rows.Close()) }()

	for rows.Next() {
		var row storedRow
		err = rows.Scan(&row.id, &row.data)
		if err != nil {
			return nil, err
		}
		stored = append(stored, row)
	}

	return stored, rows.Err()
}

func decodeGame(data string) (playedGameJSON, error) {
	decoder := json.NewDecoder(strings.NewReader(data))
	decoder.DisallowUnknownFields()

	var game playedGameJSON
	err := decoder.Decode(&game)
	if err != nil {
		return playedGameJSON{}, fmt.Errorf("%w: %w", errRowData, err)
	}

	if decoder.Decode(&struct{}{}) != io.EOF {
		return playedGameJSON{}, errRowData
	}

	return game, nil
}

func ignoreDone(err error) error {
	if errors.Is(err, sql.ErrTxDone) {
		return nil
	}

	return err
}
