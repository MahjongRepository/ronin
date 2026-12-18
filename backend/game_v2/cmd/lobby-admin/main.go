package main

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"io/fs"
	"log/slog"
	"net/url"
	"os"
	"os/signal"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"

	"github.com/MahjongRepository/ronin/backend/game_v2/internal/lobby/account"
	"github.com/MahjongRepository/ronin/backend/game_v2/internal/lobby/db"
	"github.com/MahjongRepository/ronin/backend/game_v2/internal/lobby/gameserver"
	"github.com/MahjongRepository/ronin/backend/game_v2/internal/lobby/monitoring"
	"github.com/MahjongRepository/ronin/backend/game_v2/internal/lobby/tournament"
)

const (
	exitFailed = 1
	exitUsage  = 2

	defaultBcryptRounds = 12

	completedEndReason = "completed"
)

const usage = `usage: lobby-admin <command> [arguments]

  register-bot <name>...             register each bot or rotate its key; prints "<name> <api key>" per bot
  grant-admin [-revoke] <username>   grant (or revoke) the admin flag of an account
  maintenance on|off|status          turn maintenance mode on or off, or show it
  create-tournament <owner> <name>   create a tournament owned by a human account, registering it if missing;
                                     prints "tournament_id <id>" and "owner_api_key <key>" (the previous key stops working)
  monitoring-report [-range <r>]     print the monitoring page's data for a range as one JSON document
  verify-games <game_id>...          check each game's row ended completed, read-only; prints "ok" or "FAILED"
                                     per game and the count that passed

Every command reads the database at AUTH_DATABASE_PATH; create-tournament hashes with AUTH_BCRYPT_ROUNDS;
monitoring-report also reads LOBBY_METRICS_DB_PATH, LOBBY_GAME_SERVER_URL and AUTH_INTERNAL_API_SECRET.
`

var (
	errUsage      = errors.New("wrong arguments")
	errMissing    = errors.New("required")
	errNoDatabase = errors.New("no database file at this path")
)

type command struct {
	ctx    context.Context
	getenv func(string) string
	stdout io.Writer
	stderr io.Writer
	logger *slog.Logger
}

func main() {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	code := run(ctx, os.Args[1:], os.Getenv, os.Stdout, os.Stderr)
	stop()
	os.Exit(code)
}

func run(ctx context.Context, args []string, getenv func(string) string, stdout, stderr io.Writer) int {
	if len(args) == 0 {
		return report(stderr, usage, exitUsage)
	}

	c := command{
		ctx: ctx, getenv: getenv, stdout: stdout, stderr: stderr,
		logger: slog.New(slog.NewTextHandler(stderr, &slog.HandlerOptions{Level: slog.LevelError})),
	}
	var err error
	switch name, rest := args[0], args[1:]; name {
	case "register-bot":
		err = c.registerBots(rest)
	case "grant-admin":
		err = c.grantAdmin(rest)
	case "maintenance":
		err = c.maintenance(rest)
	case "create-tournament":
		err = c.createTournament(rest)
	case "monitoring-report":
		err = c.monitoringReport(rest)
	case "verify-games":
		err = c.verifyGames(rest)
	default:
		err = fmt.Errorf("unknown command %q: %w", name, errUsage)
	}

	switch {
	case err == nil:
		return 0
	case errors.Is(err, errUsage):
		return report(stderr, fmt.Sprintf("lobby-admin: %v\n\n%s", err, usage), exitUsage)
	default:
		return report(stderr, fmt.Sprintf("lobby-admin: %v\n", err), exitFailed)
	}
}

func report(w io.Writer, text string, code int) int {
	_, err := io.WriteString(w, text)
	if err != nil {
		return exitFailed
	}

	return code
}

func (c command) env(name string) (string, error) {
	value := c.getenv(name)
	if value == "" {
		return "", fmt.Errorf("%s: %w", name, errMissing)
	}

	return value, nil
}

func (c command) withDB(use func(conn *sql.DB) error) (err error) {
	path, err := c.env("AUTH_DATABASE_PATH")
	if err != nil {
		return err
	}

	_, err = os.Stat(path)
	if errors.Is(err, fs.ErrNotExist) {
		return fmt.Errorf("AUTH_DATABASE_PATH %s: %w", path, errNoDatabase)
	}

	if err != nil {
		return fmt.Errorf("AUTH_DATABASE_PATH: %w", err)
	}

	conn, err := db.Open(c.ctx, path, c.logger)
	if err != nil {
		return err
	}
	defer func() { err = errors.Join(err, conn.Close()) }()

	return use(conn)
}

func (c command) printf(format string, args ...any) error {
	_, err := fmt.Fprintf(c.stdout, format, args...)
	return err
}

func (c command) registerBots(names []string) error {
	if len(names) == 0 {
		return fmt.Errorf("register-bot needs at least one name: %w", errUsage)
	}

	err := c.withDB(func(conn *sql.DB) error {
		for _, name := range names {
			key, err := account.IssueBotAPIKey(c.ctx, conn, name)
			if err != nil {
				return fmt.Errorf("register-bot %s: %w", name, err)
			}

			err = c.printf("%s %s\n", name, key)
			if err != nil {
				return err
			}
		}

		return nil
	})
	if err != nil {
		return err
	}

	_, err = io.WriteString(c.stderr,
		"Save these keys securely: they cannot be retrieved again, and each replaces the bot's previous key.\n")
	return err
}

func (c command) grantAdmin(args []string) error {
	flags := flag.NewFlagSet("grant-admin", flag.ContinueOnError)
	flags.SetOutput(c.stderr)
	revoke := flags.Bool("revoke", false, "revoke the flag instead of granting it")
	if flags.Parse(args) != nil || flags.NArg() != 1 {
		return fmt.Errorf("grant-admin takes one username: %w", errUsage)
	}

	username := flags.Arg(0)
	err := c.withDB(func(conn *sql.DB) error {
		return account.SetAdmin(c.ctx, conn, username, !*revoke)
	})
	if err != nil {
		return err
	}

	action := "granted to"
	if *revoke {
		action = "revoked from"
	}

	return c.printf("Admin %s %s\n", action, username)
}

func (c command) maintenance(args []string) error {
	if len(args) != 1 || (args[0] != "on" && args[0] != "off" && args[0] != "status") {
		return fmt.Errorf("maintenance takes on, off or status: %w", errUsage)
	}

	var enabled bool
	err := c.withDB(func(conn *sql.DB) error {
		if args[0] != "status" {
			setErr := db.SetMaintenanceMode(c.ctx, conn, args[0] == "on")
			if setErr != nil {
				return setErr
			}
		}

		var readErr error
		enabled, readErr = db.MaintenanceMode(c.ctx, conn)
		return readErr
	})
	if err != nil {
		return err
	}

	state := "off"
	if enabled {
		state = "on"
	}

	return c.printf("Maintenance mode is %s\n", state)
}

func (c command) bcryptRounds() (int, error) {
	value := c.getenv("AUTH_BCRYPT_ROUNDS")
	if value == "" {
		return defaultBcryptRounds, nil
	}

	rounds, err := strconv.Atoi(strings.TrimSpace(value))
	if err != nil {
		return 0, fmt.Errorf("AUTH_BCRYPT_ROUNDS: %w", err)
	}

	return rounds, nil
}

func (c command) createTournament(args []string) error {
	if len(args) != 2 {
		return fmt.Errorf("create-tournament takes an owner and a name: %w", errUsage)
	}

	rounds, err := c.bcryptRounds()
	if err != nil {
		return err
	}

	owner, name := args[0], args[1]
	var ownerID, key, tournamentID string
	err = c.withDB(func(conn *sql.DB) error {
		var issueErr error
		ownerID, key, issueErr = account.IssueHumanAPIKey(c.ctx, conn, owner, rounds)
		if issueErr != nil {
			return fmt.Errorf("create-tournament owner %s: %w", owner, issueErr)
		}

		var createErr error
		tournamentID, createErr = tournament.Create(c.ctx, conn, ownerID, name)
		return createErr
	})
	if err != nil {
		return err
	}

	_, err = fmt.Fprintf(c.stderr, "%s (id: %s) owns tournament %q; its previous API key stops working.\n",
		owner, ownerID, name)
	if err != nil {
		return err
	}

	return c.printf("tournament_id %s\nowner_api_key %s\n", tournamentID, key)
}

func (c command) monitoringReport(args []string) error {
	flags := flag.NewFlagSet("monitoring-report", flag.ContinueOnError)
	flags.SetOutput(c.stderr)
	rangeName := flags.String("range", monitoring.DefaultRange(), "the range: "+monitoring.RangeNames())
	if flags.Parse(args) != nil || flags.NArg() != 0 {
		return fmt.Errorf("monitoring-report takes only -range: %w", errUsage)
	}

	if !monitoring.IsRange(*rangeName) {
		return fmt.Errorf("monitoring-report -range %q: %w", *rangeName, errUsage)
	}

	var values [3]string
	for i, name := range [...]string{"LOBBY_METRICS_DB_PATH", "LOBBY_GAME_SERVER_URL", "AUTH_INTERNAL_API_SECRET"} {
		var err error
		values[i], err = c.env(name)
		if err != nil {
			return err
		}
	}

	metricsPath, gameServerURL, secret := values[0], values[1], values[2]
	var document any
	err := c.withDB(func(conn *sql.DB) error {
		gameServer := gameserver.New(strings.TrimRight(gameServerURL, "/"), secret, c.logger)
		var reportErr error
		document, reportErr = monitoring.New(conn, gameServer, metricsPath, nil, c.logger).Report(c.ctx, *rangeName)
		return reportErr
	})
	if err != nil {
		return err
	}

	encoded, err := json.MarshalIndent(document, "", "  ")
	if err != nil {
		return err
	}

	return c.printf("%s\n", encoded)
}

func (c command) verifyGames(gameIDs []string) (err error) {
	if len(gameIDs) == 0 {
		return errors.New("no game ids to verify")
	}

	path, err := c.env("AUTH_DATABASE_PATH")
	if err != nil {
		return err
	}

	absolute, err := filepath.Abs(path)
	if err != nil {
		return err
	}

	conn, err := sql.Open("sqlite", "file:"+(&url.URL{Path: absolute}).EscapedPath()+"?mode=ro&_busy_timeout=5000")
	if err != nil {
		return fmt.Errorf("open database %s: %w", path, err)
	}
	defer func() { err = errors.Join(err, conn.Close()) }()

	failures := 0
	for _, gameID := range gameIDs {
		problem, checkErr := c.endReasonProblem(conn, gameID)
		if checkErr != nil {
			return checkErr
		}

		if problem == "" {
			err = c.printf("ok      %s\n", gameID)
		} else {
			failures++
			err = c.printf("FAILED  %s: %s\n", gameID, problem)
		}

		if err != nil {
			return err
		}
	}

	err = c.printf("%d/%d game(s) passed the end reason check\n", len(gameIDs)-failures, len(gameIDs))
	if err != nil || failures == 0 {
		return err
	}

	return fmt.Errorf("%d game(s) did not end %s", failures, completedEndReason)
}

func (c command) endReasonProblem(conn *sql.DB, gameID string) (string, error) {
	var endReason sql.NullString
	err := conn.QueryRowContext(c.ctx, "SELECT end_reason FROM played_games WHERE id = ?", gameID).Scan(&endReason)
	switch {
	case errors.Is(err, sql.ErrNoRows):
		return "no played_games row", nil
	case err != nil:
		return "", fmt.Errorf("read the end reason of %s: %w", gameID, err)
	case !endReason.Valid:
		return fmt.Sprintf("end reason is NULL, expected %q", completedEndReason), nil
	case endReason.String != completedEndReason:
		return fmt.Sprintf("end reason is %q, expected %q", endReason.String, completedEndReason), nil
	default:
		return "", nil
	}
}
