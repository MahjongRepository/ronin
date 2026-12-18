package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"os/signal"
	"strings"
	"syscall"
)

const (
	databasePath = "/opt/ronin/data/db/ronin.db"
	replayDir    = "/opt/ronin/data/replays"
	appEnvFile   = "/opt/ronin/.env"
	exitFailed   = 1
	exitUsage    = 2
)

var errDatabaseUnreadableReported = errors.New("database unreadable")

func main() {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	code := run(ctx, os.Args[1:], os.Stdout, os.Stderr)
	stop()
	os.Exit(code)
}

func run(ctx context.Context, args []string, stdout, stderr io.Writer) int {
	flags := flag.NewFlagSet("check-logs", flag.ContinueOnError)
	flags.SetOutput(stderr)
	since := flags.String("since", "1 day ago", "a journalctl --since value; pass it as --since=VALUE")
	err := flags.Parse(args)
	if err != nil || flags.NArg() > 0 {
		return exitUsage
	}

	err = check(ctx, *since, stdout)
	if errors.Is(err, errDatabaseUnreadableReported) {
		return exitFailed
	}

	if err != nil {
		_, _ = fmt.Fprintf(stderr, "check-logs: %v\n", err)
		return exitFailed
	}

	return 0
}

func check(ctx context.Context, since string, stdout io.Writer) error {
	window, err := resolveCutoff(ctx, since)
	if err != nil {
		return err
	}

	err = write(stdout, fmt.Sprintf("Checking ronin logs since: %s (%s)\n", since, window.utcISO))
	if err != nil {
		return err
	}

	errs, err := readLogErrors(ctx, window)
	if err != nil {
		return err
	}

	view := readGameServer(ctx, appEnvFile)
	err = write(stdout, formatErrors(errs)+formatGameServer(view))
	if err != nil {
		return err
	}

	namedIDs := make(map[string]bool)
	for _, logErr := range errs {
		if logErr.gameID != "" {
			namedIDs[logErr.gameID] = true
		}
	}

	rows, err := readReportedGames(ctx, databasePath, window, namedIDs)
	if err != nil {
		writeErr := write(stdout, fmt.Sprintf("== Games: database unreadable: %v\n", err))
		return errors.Join(errDatabaseUnreadableReported, writeErr)
	}

	return write(stdout, formatGames(errs, rows, view.live, replayDir))
}

func write(w io.Writer, text string) error {
	_, err := io.WriteString(w, text)
	return err
}

func formatErrors(errs []logError) string {
	var out strings.Builder
	fmt.Fprintf(&out, "== Errors: %d\n", len(errs))
	if len(errs) == 0 {
		out.WriteString("No application errors found.\n")
	}

	for _, logErr := range errs {
		fmt.Fprintf(&out, "%s [%s] %s\n", logErr.at.Format("2006-01-02T15:04:05-07:00"), logErr.container,
			logErr.message)
	}

	return out.String()
}

func formatGameServer(view gameServerView) string {
	var out strings.Builder
	out.WriteString("== Game server\n")
	if view.failure != "" {
		out.WriteString(view.failure + "\n")
	}

	if view.status != nil {
		out.WriteString(formatStatus(view.status) + "\n")
	}

	return out.String()
}
