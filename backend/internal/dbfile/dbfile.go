package dbfile

import (
	"errors"
	"fmt"
	"io/fs"
	"log/slog"
	"os"
)

const fileMode = 0o600

var ErrDatabasePath = errors.New("database path holds a '?'")

// HardenPermissions makes the database file at path and its WAL files owner-only, logging what it cannot.
func HardenPermissions(path string, logger *slog.Logger) {
	for _, suffix := range []string{"", "-wal", "-shm"} {
		file := path + suffix
		err := os.Chmod(file, fileMode)
		if err != nil && !errors.Is(err, fs.ErrNotExist) {
			logger.Warn("could not set file permissions",
				"permissions", fmt.Sprintf("%O", fileMode), "path", file, "error", err)
		}
	}
}
