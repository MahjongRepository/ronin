package logfile

import (
	"errors"
	"fmt"
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

const (
	fileName = "app.log"
	dirMode  = 0o755
	fileMode = 0o644

	movedCheckInterval = time.Second
)

type File struct {
	mu        sync.Mutex
	path      string
	file      *os.File
	now       func() time.Time
	checkedAt time.Time
}

func Open(dir string, now func() time.Time) (*File, error) {
	err := os.MkdirAll(dir, dirMode)
	if err != nil {
		return nil, fmt.Errorf("create log dir %s: %w", dir, err)
	}

	w := &File{path: filepath.Join(dir, fileName), now: now, checkedAt: now()}
	err = w.reopen()
	if err != nil {
		return nil, err
	}

	return w, nil
}

func (w *File) reopen() error {
	file, err := os.OpenFile(w.path, os.O_CREATE|os.O_WRONLY|os.O_APPEND, fileMode)
	if err != nil {
		return fmt.Errorf("open log file %s: %w", w.path, err)
	}

	old := w.file
	w.file = file
	if old == nil {
		return nil
	}

	err = old.Close()
	if err != nil {
		return fmt.Errorf("close moved log file %s: %w", w.path, err)
	}

	return nil
}

func (w *File) reopenIfMoved() error {
	now := w.now()
	if now.Sub(w.checkedAt) < movedCheckInterval {
		return nil
	}

	w.checkedAt = now
	if !w.moved() {
		return nil
	}

	return w.reopen()
}

func (w *File) moved() bool {
	onDisk, err := os.Stat(w.path)
	if err != nil {
		return true
	}

	open, err := w.file.Stat()
	return err != nil || !os.SameFile(onDisk, open)
}

func (w *File) Write(p []byte) (int, error) {
	w.mu.Lock()
	defer w.mu.Unlock()

	err := w.reopenIfMoved()
	if err != nil {
		return 0, err
	}

	return w.file.Write(p)
}

func (w *File) Close() error {
	w.mu.Lock()
	defer w.mu.Unlock()

	return w.file.Close()
}

func NewLogger(dir string, level slog.Level, json bool) (*slog.Logger, func() error, error) {
	var out io.Writer = os.Stdout
	closeLog := func() error { return nil }
	if dir != "" {
		file, err := Open(dir, time.Now)
		if err != nil {
			return nil, nil, err
		}

		out, closeLog = io.MultiWriter(os.Stdout, file), file.Close
	}

	options := &slog.HandlerOptions{Level: level}
	if json {
		return slog.New(slog.NewJSONHandler(out, options)), closeLog, nil
	}

	return slog.New(slog.NewTextHandler(out, options)), closeLog, nil
}

var errLevel = errors.New("must be one of CRITICAL, DEBUG, ERROR, INFO, WARNING")

const LevelCritical = slog.LevelError + 4

func ParseLevel(value string) (slog.Level, error) {
	switch strings.ToUpper(strings.TrimSpace(value)) {
	case "", "INFO":
		return slog.LevelInfo, nil
	case "DEBUG":
		return slog.LevelDebug, nil
	case "WARNING":
		return slog.LevelWarn, nil
	case "ERROR":
		return slog.LevelError, nil
	case "CRITICAL":
		return LevelCritical, nil
	}

	return 0, errLevel
}

var errFormat = errors.New("must be 'json', 'console', or unset")

func IsJSONFormat(value string) (bool, error) {
	switch strings.ToLower(strings.TrimSpace(value)) {
	case "json":
		return true, nil
	case "console", "":
		return false, nil
	}

	return false, errFormat
}
