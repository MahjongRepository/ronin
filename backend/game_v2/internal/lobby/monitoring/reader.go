package monitoring

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"io/fs"
	"log/slog"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"time"

	"modernc.org/sqlite"
)

const metricsBusyTimeout = 2 * time.Second

type readFailure string

const (
	failureNone           readFailure = ""
	failureNeverCollected readFailure = "never_collected"
	failureUnavailable    readFailure = "unavailable"
)

// metricsReader reads the collector's metrics.db read-only through one short-lived connection per page,
// never through the lobby's own database handle.
type metricsReader struct {
	path   string
	logger *slog.Logger
}

func (m metricsReader) open(ctx context.Context) (*sql.DB, *sql.Conn, readFailure) {
	_, err := os.Stat(m.path)
	if errors.Is(err, fs.ErrNotExist) {
		return nil, nil, failureNeverCollected
	}

	absolute, err := filepath.Abs(m.path)
	if err != nil {
		m.logger.Warn("metrics database could not be opened", "path", m.path, "error", err)
		return nil, nil, failureUnavailable
	}

	dsn := fmt.Sprintf("file:%s?mode=ro&_busy_timeout=%d", (&url.URL{Path: absolute}).EscapedPath(),
		metricsBusyTimeout.Milliseconds())
	metricsDB, err := sql.Open("sqlite", dsn)
	if err != nil {
		m.logger.Warn("metrics database could not be opened", "path", m.path, "error", err)
		return nil, nil, failureUnavailable
	}

	conn, err := metricsDB.Conn(ctx)
	if err == nil {
		err = conn.PingContext(ctx)
	}

	if err != nil {
		m.logger.Warn("metrics database could not be opened", "path", m.path, "error", err)
		closeQuietly(metricsDB, conn)
		return nil, nil, failureUnavailable
	}

	return metricsDB, conn, failureNone
}

func closeQuietly(metricsDB *sql.DB, conn *sql.Conn) {
	if conn != nil {
		_ = conn.Close()
	}

	_ = metricsDB.Close()
}

func isNotYetCreated(err error) bool {
	sqliteErr, ok := errors.AsType[*sqlite.Error](err)
	if !ok {
		return false
	}

	message := sqliteErr.Error()
	return strings.Contains(message, "no such table") || strings.Contains(message, "no such column")
}

// failureOf classifies a failed query: a missing table or column was never collected, anything else
// (locked, malformed, corrupt) is unavailable and logged.
func (m metricsReader) failureOf(err error) readFailure {
	if isNotYetCreated(err) {
		return failureNeverCollected
	}

	m.logger.Warn("metrics database read failed", "path", m.path, "error", err)
	return failureUnavailable
}
