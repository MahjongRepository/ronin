package main

import (
	"errors"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"testing"

	"github.com/google/go-cmp/cmp"
)

func TestRun_WhenDatabasePathIsMissing_ShouldFailWithoutCreatingIt(t *testing.T) {
	tests := []struct {
		name     string
		args     []string
		wantCode int
	}{
		{name: "database command", args: []string{"maintenance", "status"}, wantCode: exitFailed},
		{name: "unknown range", args: []string{"monitoring-report", "-range", "2h"}, wantCode: exitUsage},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			dir := filepath.Join(t.TempDir(), "missing")
			env := map[string]string{
				"AUTH_DATABASE_PATH":       filepath.Join(dir, "storage.db"),
				"LOBBY_METRICS_DB_PATH":    filepath.Join(dir, "metrics.db"),
				"LOBBY_GAME_SERVER_URL":    "http://127.0.0.1:1",
				"AUTH_INTERNAL_API_SECRET": "secret",
			}

			code := run(t.Context(), tc.args, func(name string) string { return env[name] }, io.Discard, io.Discard)

			if diff := cmp.Diff(tc.wantCode, code); diff != "" {
				t.Errorf("exit code (-want +got):\n%s", diff)
			}
			if _, err := os.Stat(dir); !errors.Is(err, fs.ErrNotExist) {
				t.Errorf("database directory stat error = %v, want it absent", err)
			}
		})
	}
}
