package commandlog_test

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"maps"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/google/go-cmp/cmp"

	"github.com/MahjongRepository/ronin/backend/internal/commandlog"
)

const failedWriteCode = 99

func commandWriting(stdout, stderr string, code int) commandlog.RunFunc {
	return func(_ context.Context, _ []string, _ func(string) string, out, errOut io.Writer) int {
		_, outErr := io.WriteString(out, stdout)
		_, errOutErr := io.WriteString(errOut, stderr)
		if outErr != nil || errOutErr != nil {
			return failedWriteCode
		}

		return code
	}
}

func envOf(path string) func(string) string {
	return func(name string) string {
		return map[string]string{commandlog.FileEnv: path, "LOG_FORMAT": "json", "APP_VERSION": "1.2.3"}[name]
	}
}

func readLines(t *testing.T, path string) []map[string]any {
	t.Helper()
	content, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("read the log: %v", err)
	}

	var lines []map[string]any
	for line := range strings.Lines(string(content)) {
		var fields map[string]any
		err = json.Unmarshal([]byte(line), &fields)
		if err != nil {
			t.Fatalf("decode the log line %q: %v", line, err)
		}

		for _, varying := range []string{"time", "pid", "duration_ms"} {
			delete(fields, varying)
		}

		lines = append(lines, fields)
	}

	return lines
}

func TestCommand_WhenItRuns_ShouldLogItsStartAndItsOutcomeAndPassTheOutputThrough(t *testing.T) {
	tests := []struct {
		name    string
		command commandlog.Command
		code    int
		outcome map[string]any
	}{
		{
			name: "success with a result line",
			command: commandlog.Command{
				Stdout: commandlog.StdoutEndsInResult, Run: commandWriting("skipped game a\n7 rows written\n", "a note\n", 0),
			},
			outcome: map[string]any{"level": "INFO", "exit_code": 0.0, "result": "7 rows written"},
		},
		{
			name:    "success with a private stdout",
			command: commandlog.Command{Run: commandWriting("bot secret-key\n", "", 0)},
			outcome: map[string]any{"level": "INFO", "exit_code": 0.0},
		},
		{
			name:    "failure with a private stdout",
			command: commandlog.Command{Run: commandWriting("bot secret-key\n", "no database\n", 1)},
			code:    1,
			outcome: map[string]any{"level": "ERROR", "exit_code": 1.0, "error": "no database"},
		},
		{
			name:    "wrong arguments",
			command: commandlog.Command{Run: commandWriting("", "usage\n", commandlog.ExitUsage)},
			code:    commandlog.ExitUsage,
			outcome: map[string]any{"level": "WARN", "exit_code": 2.0, "error": "usage"},
		},
		{
			name:    "failure with a long error",
			command: commandlog.Command{Run: commandWriting("", strings.Repeat("x", 1500), 1)},
			code:    1,
			outcome: map[string]any{
				"level": "ERROR", "exit_code": 1.0, "error": strings.Repeat("x", 1024) + " ... (476 more bytes)",
			},
		},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			path := filepath.Join(t.TempDir(), "logs", "commands.log")
			tc.command.Name = "tool"
			var wantOut, wantErr, stdout, stderr bytes.Buffer
			tc.command.Run(t.Context(), nil, nil, &wantOut, &wantErr)

			code := tc.command.RunLogged(t.Context(), []string{"-all", "x"}, envOf(path), &stdout, &stderr)

			if code != tc.code || stdout.String() != wantOut.String() || stderr.String() != wantErr.String() {
				t.Errorf("RunLogged = %d, stdout %q, stderr %q; want %d, %q, %q",
					code, stdout.String(), stderr.String(), tc.code, wantOut.String(), wantErr.String())
			}

			run := map[string]any{"command": "tool", "args": []any{"-all", "x"}, "app_version": "1.2.3"}
			started := map[string]any{"level": "INFO", "msg": "command started"}
			finished := map[string]any{"msg": "command finished"}
			maps.Copy(started, run)
			maps.Copy(finished, run)
			maps.Copy(finished, tc.outcome)

			if diff := cmp.Diff([]map[string]any{started, finished}, readLines(t, path)); diff != "" {
				t.Errorf("log (-want +got):\n%s", diff)
			}
		})
	}
}

func TestCommand_WhenTheLogCannotBeOpened_ShouldRunAnywayAndSaySoOnStderr(t *testing.T) {
	var stdout, stderr bytes.Buffer
	command := commandlog.Command{Name: "tool", Run: commandWriting("done\n", "", 0)}

	code := command.RunLogged(t.Context(), nil, envOf(t.TempDir()), &stdout, &stderr)

	if code != 0 || stdout.String() != "done\n" || !strings.Contains(stderr.String(), commandlog.FileEnv) {
		t.Errorf("RunLogged = %d, stdout %q, stderr %q; want a normal run and a complaint naming %s",
			code, stdout.String(), stderr.String(), commandlog.FileEnv)
	}
}
