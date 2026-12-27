package commandlog

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"os"
	"os/signal"
	"path/filepath"
	"strings"
	"syscall"
	"time"
)

const (
	FileEnv = "COMMAND_LOG_FILE"

	ExitUsage = 2

	dirMode  = 0o755
	fileMode = 0o644
)

type StdoutPolicy bool

const (
	StdoutPrivate      StdoutPolicy = false
	StdoutEndsInResult StdoutPolicy = true
)

type RunFunc func(ctx context.Context, args []string, getenv func(string) string, stdout, stderr io.Writer) int

// Command is a command whose runs go to the app log. Its arguments and, when it fails, its stderr are
// logged, so neither may hold a secret; its stdout's last line only under StdoutEndsInResult.
type Command struct {
	Name   string
	Stdout StdoutPolicy
	Run    RunFunc
}

// Main runs the command with the process's arguments, environment and signals, and returns its exit code.
func (c Command) Main() int {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	return c.RunLogged(ctx, os.Args[1:], os.Getenv, os.Stdout, os.Stderr)
}

// RunLogged runs the command between a start and a finish line in the file FileEnv names. A log it
// cannot write is reported on stderr and never stops the command or changes its exit code.
func (c Command) RunLogged(
	ctx context.Context, args []string, getenv func(string) string, stdout, stderr io.Writer,
) int {
	path := getenv(FileEnv)
	if path == "" {
		return c.Run(ctx, args, getenv, stdout, stderr)
	}

	log, err := open(path, getenv)
	if err != nil {
		complain(stderr, err)
		return c.Run(ctx, args, getenv, stdout, stderr)
	}

	attrs := []slog.Attr{slog.String("command", c.Name), slog.Any("args", args), slog.Int("pid", os.Getpid())}
	for _, name := range [...]string{"APP_VERSION", "GIT_COMMIT"} {
		if value := getenv(name); value != "" {
			attrs = append(attrs, slog.String(strings.ToLower(name), value))
		}
	}

	log.write(ctx, slog.LevelInfo, "command started", attrs)

	var result lastLine
	if c.Stdout == StdoutEndsInResult {
		stdout = io.MultiWriter(stdout, &result)
	}

	var failure head
	startedAt := time.Now()
	code := c.Run(ctx, args, getenv, stdout, io.MultiWriter(stderr, &failure))

	attrs = append(attrs, slog.Int64("duration_ms", time.Since(startedAt).Milliseconds()), slog.Int("exit_code", code))
	if line := result.String(); line != "" {
		attrs = append(attrs, slog.String("result", line))
	}

	level := levelOf(code)
	if level != slog.LevelInfo {
		attrs = append(attrs, slog.String("error", failure.String()))
	}

	log.write(ctx, level, "command finished", attrs)
	err = log.close()
	if err != nil {
		complain(stderr, err)
	}

	return code
}

func levelOf(code int) slog.Level {
	switch code {
	case 0:
		return slog.LevelInfo
	case ExitUsage:
		return slog.LevelWarn
	default:
		return slog.LevelError
	}
}

func complain(stderr io.Writer, err error) {
	_, _ = fmt.Fprintf(stderr, "this run is missing from the command log: %v\n", err)
}

type commandLog struct {
	file    *os.File
	handler slog.Handler
	err     error
}

func open(path string, getenv func(string) string) (*commandLog, error) {
	err := os.MkdirAll(filepath.Dir(path), dirMode)
	if err != nil {
		return nil, fmt.Errorf("%s: %w", FileEnv, err)
	}

	file, err := os.OpenFile(path, os.O_CREATE|os.O_WRONLY|os.O_APPEND, fileMode)
	if err != nil {
		return nil, fmt.Errorf("%s: %w", FileEnv, err)
	}

	if strings.EqualFold(getenv("LOG_FORMAT"), "json") {
		return &commandLog{file: file, handler: slog.NewJSONHandler(file, nil)}, nil
	}

	return &commandLog{file: file, handler: slog.NewTextHandler(file, nil)}, nil
}

func (l *commandLog) write(ctx context.Context, level slog.Level, message string, attrs []slog.Attr) {
	record := slog.NewRecord(time.Now(), level, message, 0)
	record.AddAttrs(attrs...)
	l.err = errors.Join(l.err, l.handler.Handle(ctx, record))
}

func (l *commandLog) close() error {
	return errors.Join(l.err, l.file.Close())
}
