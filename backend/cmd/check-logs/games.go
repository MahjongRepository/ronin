package main

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"maps"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"time"

	"github.com/MahjongRepository/ronin/backend/internal/database"
	"github.com/MahjongRepository/ronin/backend/internal/replayfile"
)

const (
	gameServerURL       = "http://127.0.0.1:8711"
	internalSecretKey   = "AUTH_INTERNAL_API_SECRET"
	httpTimeout         = 5 * time.Second
	databaseBusyTimeout = 10 * time.Second
	completed           = "completed"
)

type gameRow struct {
	gameID    string
	startedAt string
	endedAt   string
	endReason string
	ended     bool
	players   []string
	readable  bool
}

type liveGames struct {
	known bool
	ids   map[string]bool
}

type gameServerView struct {
	status  map[string]any
	live    liveGames
	failure string
}

func readReportedGames(ctx context.Context, databasePath string, since cutoff, namedIDs map[string]bool) (
	rows []gameRow, err error,
) {
	conn, err := database.OpenReadOnly(databasePath, databaseBusyTimeout)
	if err != nil {
		return nil, err
	}
	defer func() { err = errors.Join(err, conn.Close()) }()

	ids := slices.AppendSeq([]string{}, maps.Keys(namedIDs))
	slices.Sort(ids)
	named, err := json.Marshal(ids)
	if err != nil {
		return nil, err
	}

	result, err := conn.QueryContext(ctx,
		"SELECT id, started_at, ended_at, end_reason, data FROM played_games "+
			"WHERE (started_at >= ? AND (end_reason IS NULL OR end_reason <> ?)) "+
			"OR id IN (SELECT value FROM json_each(?)) ORDER BY started_at",
		since.utcISO, completed, string(named))
	if err != nil {
		return nil, err
	}
	defer func() { err = errors.Join(err, result.Close()) }()

	for result.Next() {
		var row gameRow
		var endedAt, endReason, data sql.NullString
		err = result.Scan(&row.gameID, &row.startedAt, &endedAt, &endReason, &data)
		if err != nil {
			return nil, err
		}

		row.endedAt = endedAt.String
		row.endReason, row.ended = endReason.String, endReason.Valid
		row.players, row.readable = standingNames(data)
		rows = append(rows, row)
	}

	return rows, result.Err()
}

func standingNames(data sql.NullString) ([]string, bool) {
	var payload map[string]json.RawMessage
	if !data.Valid || json.Unmarshal([]byte(data.String), &payload) != nil {
		return nil, false
	}

	var standings []json.RawMessage
	if json.Unmarshal(payload["standings"], &standings) != nil || standings == nil {
		return nil, false
	}

	names := make([]string, 0, len(standings))
	for _, raw := range standings {
		names = append(names, standingName(raw))
	}

	return names, true
}

func standingName(raw json.RawMessage) string {
	var standing map[string]json.RawMessage
	if json.Unmarshal(raw, &standing) != nil {
		return "?"
	}

	name, ok := standing["name"]
	if !ok {
		return "?"
	}

	var text string
	if json.Unmarshal(name, &text) == nil {
		return text
	}

	return string(name)
}

func readInternalSecret(envFile string) (string, error) {
	content, err := os.ReadFile(envFile)
	if err != nil {
		return "", err
	}

	for line := range strings.Lines(string(content)) {
		key, value, found := strings.Cut(strings.TrimRight(line, "\r\n"), "=")
		if found && strings.TrimSpace(key) == internalSecretKey {
			return strings.Trim(strings.TrimSpace(value), `'"`), nil
		}
	}

	return "", nil
}

func fetchJSON(ctx context.Context, client *http.Client, path, authorization string) (any, error) {
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, gameServerURL+path, http.NoBody)
	if err != nil {
		return nil, err
	}

	if authorization != "" {
		request.Header.Set("Authorization", authorization)
	}

	response, err := client.Do(request)
	if err != nil {
		return nil, err
	}
	defer func() { _ = response.Body.Close() }()

	if response.StatusCode < 200 || response.StatusCode > 299 {
		return nil, fmt.Errorf("HTTP %s", response.Status)
	}

	decoder := json.NewDecoder(response.Body)
	decoder.UseNumber()
	var body any
	err = decoder.Decode(&body)
	if err != nil {
		return nil, fmt.Errorf("decode %s: %w", path, err)
	}

	return body, nil
}

func liveGamesOf(playing any) liveGames {
	body, _ := playing.(map[string]any)
	games, ok := body["games"].([]any)
	if !ok {
		return liveGames{}
	}

	ids := make(map[string]bool, len(games))
	for _, game := range games {
		entry, isObject := game.(map[string]any)
		gameID, isString := entry["game_id"].(string)
		if !isObject || !isString {
			return liveGames{}
		}

		ids[gameID] = true
	}

	return liveGames{known: true, ids: ids}
}

func readGameServer(ctx context.Context, envFile string) gameServerView {
	client := &http.Client{
		Timeout:       httpTimeout,
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}
	status, err := fetchJSON(ctx, client, "/status", "")
	if err != nil {
		return gameServerView{failure: fmt.Sprintf("game server unreachable: %v", err)}
	}

	statusView, _ := status.(map[string]any)
	secret, err := readInternalSecret(envFile)
	if err != nil {
		return gameServerView{status: statusView, failure: fmt.Sprintf("cannot read %s: %v", envFile, err)}
	}

	if secret == "" {
		return gameServerView{status: statusView, failure: fmt.Sprintf("no %s in %s", internalSecretKey, envFile)}
	}

	playing, err := fetchJSON(ctx, client, "/games", "Bearer "+secret)
	if err != nil {
		return gameServerView{status: statusView, failure: fmt.Sprintf("game server /games failed: %v", err)}
	}

	live := liveGamesOf(playing)
	if !live.known {
		return gameServerView{status: statusView, failure: "game server /games answered without a games list"}
	}

	return gameServerView{status: statusView, live: live}
}

func describeState(row *gameRow, live liveGames) string {
	switch {
	case row == nil:
		return "no played_games row (never started, withdrawn, or a test game)"
	case row.ended:
		return row.endReason
	case !live.known:
		return "unfinished in the database, live state unknown"
	case live.ids[row.gameID]:
		return "live"
	default:
		return "unfinished in the database, absent from the game server's games (starting, ending, or lost)"
	}
}

func describeReplay(replayDir, gameID string) string {
	if !replayfile.IsValidGameID(gameID) {
		return "no replay"
	}

	info, err := os.Stat(filepath.Join(replayDir, filepath.FromSlash(replayfile.Path(gameID))))
	switch {
	case errors.Is(err, fs.ErrNotExist):
		return "no replay"
	case err != nil:
		return fmt.Sprintf("replay unreadable: %v", err)
	case !info.Mode().IsRegular():
		return "replay unreadable: not a regular file"
	default:
		return "replay saved"
	}
}

func formatStatus(status map[string]any) string {
	value := func(key string) string {
		v, ok := status[key]
		if !ok {
			return "-"
		}

		return fmt.Sprint(v)
	}

	counters := []string{
		"turn timeouts " + value("timeouts_turn"),
		"meld timeouts " + value("timeouts_meld"),
		"round advance timeouts " + value("timeouts_round_advance"),
		"AI replacements " + value("ai_replacements"),
		"1011 closes " + value("closes_1011"),
	}
	return fmt.Sprintf("version %s, %s active, %s pending; since its start: %s",
		value("version"), value("active_games"), value("pending_games"), strings.Join(counters, ", "))
}

func formatGames(errs []logError, rows []gameRow, live liveGames, replayDir string) string {
	errorCounts := make(map[string]int)
	for _, logErr := range errs {
		if logErr.gameID != "" {
			errorCounts[logErr.gameID]++
		}
	}

	rowsByID := make(map[string]*gameRow, len(rows))
	gameIDs := make([]string, 0, len(rows)+len(errorCounts))
	for i := range rows {
		rowsByID[rows[i].gameID] = &rows[i]
		gameIDs = append(gameIDs, rows[i].gameID)
	}

	for _, gameID := range slices.Sorted(maps.Keys(errorCounts)) {
		if rowsByID[gameID] == nil {
			gameIDs = append(gameIDs, gameID)
		}
	}

	var out bytes.Buffer
	fmt.Fprintf(&out, "== Games named in errors or not completed in the window: %d\n", len(gameIDs))
	if len(gameIDs) == 0 {
		out.WriteString("No games to report.\n")
	}

	for _, gameID := range gameIDs {
		row := rowsByID[gameID]
		fmt.Fprintf(&out, "%s: %s; %d errors; %s\n", gameID, describeState(row, live), errorCounts[gameID],
			describeReplay(replayDir, gameID))
		if row != nil {
			fmt.Fprintf(&out, "started %s, ended %s; players: %s\n", row.startedAt, orDash(row.endedAt),
				playersText(row))
		}
	}

	return out.String()
}

func orDash(text string) string {
	if text == "" {
		return "-"
	}

	return text
}

func playersText(row *gameRow) string {
	if !row.readable {
		return "unreadable data"
	}

	return strings.Join(row.players, ", ")
}
