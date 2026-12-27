package main

import (
	"context"
	"flag"
	"fmt"
	"io"
	"log/slog"
	"os"
	"os/signal"
	"syscall"
)

const (
	exitFailed = 1
	exitUsage  = 2
)

func main() {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	code := run(ctx, os.Args[1:], os.Getenv, os.Stdout, os.Stderr)
	stop()
	os.Exit(code)
}

func run(ctx context.Context, args []string, getenv func(string) string, stdout, stderr io.Writer) int {
	flags := flag.NewFlagSet("prune-solo-games", flag.ContinueOnError)
	flags.SetOutput(stderr)
	dir := flags.String("replay-dir", getenv("GAME_REPLAY_DIR"), "directory of the stored replays")
	database := flags.String("database", getenv("AUTH_DATABASE_PATH"), "SQLite database shared with the lobby")
	apply := flags.Bool("apply", false,
		"remove the listed games' replays, delete their rows and rebuild player_stats, tournament_player_stats and player_achievements; "+
			"without it nothing changes")
	skipUnreadable := flags.Bool("skip-unreadable", false,
		"rebuild player_stats, tournament_player_stats and player_achievements skipping the games whose replay is missing, "+
			"of an old version or unreadable")
	err := flags.Parse(args)
	if err != nil {
		return exitUsage
	}

	if *dir == "" || *database == "" || flags.NArg() > 0 {
		return report(stderr, "prune-solo-games needs a replay directory (GAME_REPLAY_DIR or -replay-dir) "+
			"and a database (AUTH_DATABASE_PATH or -database), and takes no arguments\n", exitUsage)
	}

	logger := slog.New(slog.NewTextHandler(stderr, nil))
	cfg := config{replayDir: *dir, databasePath: *database, apply: *apply, skipUnreadable: *skipUnreadable}
	err = prune(ctx, cfg, logger, stdout)
	if err != nil {
		return report(stderr, fmt.Sprintf("prune-solo-games failed:\n%v\n", err), exitFailed)
	}

	return 0
}

func report(w io.Writer, text string, code int) int {
	_, err := io.WriteString(w, text)
	if err != nil {
		return exitFailed
	}

	return code
}
