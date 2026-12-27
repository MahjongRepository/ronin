package main

import (
	"context"
	"flag"
	"fmt"
	"io"
	"log/slog"
	"os"

	"github.com/MahjongRepository/ronin/backend/internal/commandlog"
)

const (
	exitFailed = 1
	exitUsage  = commandlog.ExitUsage
)

func main() {
	command := commandlog.Command{Name: "stats-rebuild", Stdout: commandlog.StdoutEndsInResult, Run: run}
	os.Exit(command.Main())
}

func run(ctx context.Context, args []string, getenv func(string) string, stdout, stderr io.Writer) int {
	flags := flag.NewFlagSet("stats-rebuild", flag.ContinueOnError)
	flags.SetOutput(stderr)
	dir := flags.String("replay-dir", getenv("GAME_REPLAY_DIR"), "directory of the stored replays")
	database := flags.String("database", getenv("AUTH_DATABASE_PATH"), "SQLite database shared with the lobby")
	skipUnreadable := flags.Bool("skip-unreadable", false,
		"skip the games whose replay is missing, of an old version or unreadable, and print their ids")
	err := flags.Parse(args)
	if err != nil {
		return exitUsage
	}

	if *dir == "" || *database == "" || flags.NArg() > 0 {
		return report(stderr, "stats-rebuild needs a replay directory (GAME_REPLAY_DIR or -replay-dir) "+
			"and a database (AUTH_DATABASE_PATH or -database), and takes no arguments\n", exitUsage)
	}

	logger := slog.New(slog.NewTextHandler(stderr, nil))
	cfg := config{replayDir: *dir, databasePath: *database, skipUnreadable: *skipUnreadable}
	written, err := rebuild(ctx, cfg, logger, stdout)
	if err != nil {
		return report(stderr, fmt.Sprintf("stats-rebuild wrote nothing:\n%v\n", err), exitFailed)
	}

	return report(stdout, fmt.Sprintf("player_stats: %d rows written\n", written), 0)
}

func report(w io.Writer, text string, code int) int {
	_, err := io.WriteString(w, text)
	if err != nil {
		return exitFailed
	}

	return code
}
