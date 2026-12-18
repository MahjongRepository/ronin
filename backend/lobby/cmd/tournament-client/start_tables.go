package main

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"slices"
	"strings"
	"time"
)

const (
	defaultOnlineTimeoutSeconds = 60.0
	onlinePollInterval          = 500 * time.Millisecond
)

func startTablesCommand(ctx context.Context, args []string, stdout, stderr io.Writer) error {
	flags, common := newFlagSet("start-tables", stderr)
	onlineTimeout := flags.Float64("online-timeout", defaultOnlineTimeoutSeconds,
		"the seconds to wait for every player to be online")
	players, err := parsePlayers("start-tables", flags, common, args)
	if err != nil {
		return err
	}

	api := newTournamentAPI(common, slog.New(slog.NewTextHandler(stdout, nil)))
	err = api.waitUntilOnline(ctx, players, time.Duration(*onlineTimeout*float64(time.Second)))
	if err != nil {
		return err
	}

	return api.startTables(ctx, splitTables(players))
}

func (a tournamentAPI) findMissingPlayers(ctx context.Context, players []string) ([]string, error) {
	path := a.tournamentPath()
	status, body, err := a.do(ctx, http.MethodGet, path, nil)
	if err != nil {
		return nil, err
	}

	if status != http.StatusOK {
		return nil, fmt.Errorf("GET %s -> %d %s", path, status, body)
	}

	var snapshot struct {
		Online []string `json:"online"`
	}
	err = json.Unmarshal(body, &snapshot)
	if err != nil {
		return nil, fmt.Errorf("GET %s: decode the snapshot: %w", path, err)
	}

	var missing []string
	for _, player := range players {
		if !slices.Contains(snapshot.Online, player) {
			missing = append(missing, player)
		}
	}

	return missing, nil
}

func (a tournamentAPI) waitUntilOnline(ctx context.Context, players []string, timeout time.Duration) error {
	deadline := time.Now().Add(timeout)
	for {
		missing, err := a.findMissingPlayers(ctx, players)
		if err != nil || len(missing) == 0 {
			return err
		}

		if !time.Now().Before(deadline) {
			a.logger.Error("not online in time", "timeout", timeout, "missing", strings.Join(missing, ", "))
			return errLogged
		}

		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(onlinePollInterval):
		}
	}
}

func (a tournamentAPI) startTables(ctx context.Context, tables [][]string) error {
	status, body, results, err := a.startGames(ctx, tables)
	if err != nil {
		return err
	}

	if status != http.StatusOK {
		a.logger.Error("starting the tables refused", "tournament", a.tournament, "status", status, "body", string(body))
		return errLogged
	}

	if len(results) != len(tables) || slices.ContainsFunc(results, func(r startResult) bool { return r.GameID == "" }) {
		a.logger.Error("a table did not start", "body", string(body))
		return errLogged
	}

	a.logger.Info("started tables", "tables", len(tables), "tournament", a.tournament)
	return nil
}
