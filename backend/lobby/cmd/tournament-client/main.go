package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/url"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"
)

const (
	exitFailed = 1
	exitUsage  = 2

	tableSize   = 4
	httpTimeout = 30 * time.Second
)

const usage = `usage: tournament-client <command> -lobby-url URL -tournament ID -api-key=KEY [flags] <player>...

  start-tables [-online-timeout SECONDS]   wait until every player is online on the tournament page, then start
                                           them as consecutive tables of four, each seated East to North in order
  manage -log PATH                         follow the events socket, wait for the players, start them as shuffled
                                           tables of four and check every game starts, ends completed and keeps
                                           the submitted turn order; every response and event goes to PATH

Pass the API key joined to its flag (-api-key=KEY): a key may start with "-".
`

var (
	errUsage  = errors.New("wrong arguments")
	errLogged = errors.New("failed, see the log")
)

type tournamentAPI struct {
	client     *http.Client
	lobbyURL   string
	tournament string
	apiKey     string
	logger     *slog.Logger
}

func main() {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	code := run(ctx, os.Args[1:], os.Stdout, os.Stderr)
	stop()
	os.Exit(code)
}

func run(ctx context.Context, args []string, stdout, stderr io.Writer) int {
	if len(args) == 0 {
		return report(stderr, usage, exitUsage)
	}

	var err error
	switch name, rest := args[0], args[1:]; name {
	case "start-tables":
		err = startTablesCommand(ctx, rest, stdout, stderr)
	case "manage":
		err = manageCommand(ctx, rest, stdout, stderr)
	default:
		err = fmt.Errorf("unknown command %q: %w", name, errUsage)
	}

	switch {
	case err == nil:
		return 0
	case errors.Is(err, errUsage):
		return report(stderr, fmt.Sprintf("tournament-client: %v\n\n%s", err, usage), exitUsage)
	case errors.Is(err, errLogged):
		return exitFailed
	default:
		return report(stderr, fmt.Sprintf("tournament-client: %v\n", err), exitFailed)
	}
}

func report(w io.Writer, text string, code int) int {
	_, err := io.WriteString(w, text)
	if err != nil {
		return exitFailed
	}

	return code
}

type commonFlags struct {
	lobbyURL   *string
	tournament *string
	apiKey     *string
}

func newFlagSet(name string, stderr io.Writer) (*flag.FlagSet, commonFlags) {
	flags := flag.NewFlagSet(name, flag.ContinueOnError)
	flags.SetOutput(stderr)
	return flags, commonFlags{
		lobbyURL:   flags.String("lobby-url", "", "the lobby's base URL"),
		tournament: flags.String("tournament", "", "the tournament id"),
		apiKey:     flags.String("api-key", "", "the tournament owner's API token"),
	}
}

func parsePlayers(name string, flags *flag.FlagSet, common commonFlags, args []string) ([]string, error) {
	if flags.Parse(args) != nil {
		return nil, fmt.Errorf("%s: bad flags: %w", name, errUsage)
	}

	if *common.lobbyURL == "" || *common.tournament == "" || *common.apiKey == "" {
		return nil, fmt.Errorf("%s needs -lobby-url, -tournament and -api-key: %w", name, errUsage)
	}

	players := flags.Args()
	if len(players) == 0 || len(players)%tableSize != 0 {
		return nil, fmt.Errorf("%s: %d players do not fill tables of %d: %w", name, len(players), tableSize, errUsage)
	}

	return players, nil
}

func newTournamentAPI(common commonFlags, logger *slog.Logger) tournamentAPI {
	return tournamentAPI{
		client: &http.Client{
			Timeout:       httpTimeout,
			CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
		},
		lobbyURL:   strings.TrimRight(*common.lobbyURL, "/"),
		tournament: *common.tournament,
		apiKey:     *common.apiKey,
		logger:     logger,
	}
}

func (a tournamentAPI) tournamentPath() string {
	return "/api/tournaments/" + url.PathEscape(a.tournament)
}

func (a tournamentAPI) do(ctx context.Context, method, path string, body any) (int, []byte, error) {
	var payload io.Reader
	if body != nil {
		encoded, err := json.Marshal(body)
		if err != nil {
			return 0, nil, err
		}

		payload = bytes.NewReader(encoded)
	}

	req, err := http.NewRequestWithContext(ctx, method, a.lobbyURL+path, payload)
	if err != nil {
		return 0, nil, err
	}

	req.Header.Set("X-API-Key", a.apiKey)
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}

	resp, err := a.client.Do(req)
	if err != nil {
		return 0, nil, err
	}
	defer func() { _ = resp.Body.Close() }()

	data, err := io.ReadAll(resp.Body)
	if err != nil {
		return 0, nil, fmt.Errorf("%s %s: read the response: %w", method, path, err)
	}

	return resp.StatusCode, data, nil
}

type startResult struct {
	GameID string `json:"game_id"`
}

func (a tournamentAPI) startGames(ctx context.Context, tables [][]string) (int, []byte, []startResult, error) {
	path := a.tournamentPath() + "/games"
	status, body, err := a.do(ctx, http.MethodPost, path, map[string][][]string{"games": tables})
	if err != nil || status != http.StatusOK {
		return status, body, nil, err
	}

	var decoded struct {
		Results []startResult `json:"results"`
	}
	err = json.Unmarshal(body, &decoded)
	if err != nil {
		return status, body, nil, fmt.Errorf("POST %s: decode the results: %w", path, err)
	}

	return status, body, decoded.Results, nil
}

func splitTables(players []string) [][]string {
	var tables [][]string
	for start := 0; start < len(players); start += tableSize {
		tables = append(tables, players[start:start+tableSize])
	}

	return tables
}
