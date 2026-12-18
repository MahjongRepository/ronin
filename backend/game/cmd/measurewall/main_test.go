package main

import (
	"bytes"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/google/go-cmp/cmp"
)

func runMeasurement(t *testing.T, args ...string) string {
	t.Helper()
	var stdout, stderr bytes.Buffer
	code := run(args, &stdout, &stderr)
	if code != 0 {
		t.Fatalf("run(%v) = %d, stderr %q", args, code, stderr.String())
	}

	return stdout.String()
}

func withoutElapsedLine(report string) string {
	lines := strings.Split(report, "\n")
	kept := lines[:0]
	for _, line := range lines {
		if !strings.HasPrefix(line, "  elapsed ") {
			kept = append(kept, line)
		}
	}

	return strings.Join(kept, "\n")
}

func TestRun_WhenGivenThePythonMeasurementsArguments_ShouldPrintItsReport(t *testing.T) {
	want, err := os.ReadFile(filepath.Join("testdata", "python_report.txt"))
	if err != nil {
		t.Fatalf("read the Python report: %v", err)
	}

	got := runMeasurement(t, "-games", "200", "-rounds", "3", "-experiment-seed", "5")
	if diff := cmp.Diff(string(want), withoutElapsedLine(got)); diff != "" {
		t.Errorf("report differs from the Python measurement's (-python +go):\n%s", diff)
	}
}
