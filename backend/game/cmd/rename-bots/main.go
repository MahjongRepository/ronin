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
	command := commandlog.Command{Name: "rename-bots", Stdout: commandlog.StdoutEndsInResult, Run: run}
	os.Exit(command.Main())
}

func run(ctx context.Context, args []string, getenv func(string) string, stdout, stderr io.Writer) int {
	flags := flag.NewFlagSet("rename-bots", flag.ContinueOnError)
	flags.SetOutput(stderr)
	dir := flags.String("replay-dir", getenv("GAME_REPLAY_DIR"), "directory of the stored replays")
	database := flags.String("database", getenv("AUTH_DATABASE_PATH"), "SQLite database shared with the lobby")
	dryRun := flags.Bool("dry-run", false, "list the seats to rename and the games that would fail, and write nothing")
	err := flags.Parse(args)
	if err != nil {
		return exitUsage
	}

	if *dir == "" || *database == "" || flags.NArg() > 0 {
		return report(stderr, "rename-bots needs a replay directory (GAME_REPLAY_DIR or -replay-dir) "+
			"and a database (AUTH_DATABASE_PATH or -database), and takes no arguments\n", exitUsage)
	}

	logger := slog.New(slog.NewTextHandler(stderr, nil))
	cfg := config{replayDir: *dir, databasePath: *database, dryRun: *dryRun}
	done, err := renameBots(ctx, cfg, logger, stdout)

	code := 0
	if err != nil {
		code = report(stderr, fmt.Sprintf("rename-bots failed, run it again once this is solved:\n%v\n", err), exitFailed)
	}

	verb := "renamed"
	if *dryRun {
		verb = "would rename"
	}

	return report(stdout, fmt.Sprintf("%s %d bot seats in %d games\n", verb, done.seats, done.games), code)
}

func report(w io.Writer, text string, code int) int {
	_, err := io.WriteString(w, text)
	if err != nil {
		return exitFailed
	}

	return code
}
