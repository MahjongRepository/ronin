package main

import (
	"bytes"
	"io"
	"os"
	"path/filepath"
	"testing"

	"github.com/google/go-cmp/cmp"
)

func TestFixtureDir_WhenCommittedFilesDiffer_ShouldNameEachOrphanedMissingAndStaleOne(t *testing.T) {
	dir := t.TempDir()
	for name, content := range map[string]string{"kept.json": "same", "changed.json": "old", "orphan.json": "x", "a.txt": "y"} {
		err := os.WriteFile(filepath.Join(dir, name), []byte(content), 0o600)
		if err != nil {
			t.Fatalf("write %s: %v", name, err)
		}
	}

	problems, err := fixtureDir{path: dir, suffix: ".json"}.drift(map[string][]byte{
		"kept.json": []byte("same"), "changed.json": []byte("new"), "new.json": []byte("z"),
	})
	if err != nil {
		t.Fatalf("drift error = %v", err)
	}

	want := []string{"orphaned: orphan.json (no scenario produces it)", "stale: changed.json", "missing: new.json"}
	if diff := cmp.Diff(want, problems); diff != "" {
		t.Errorf("drift problems (-want +got):\n%s", diff)
	}
}

func TestRun_WhenTheFixturesWereJustWritten_ShouldFindNoDrift(t *testing.T) {
	dirs := []string{"-seat-scenarios", t.TempDir(), "-replays", t.TempDir(), "-sanma-replays", t.TempDir()}
	var stdout, stderr bytes.Buffer
	if code := run(t.Context(), dirs, io.Discard, &stderr); code != 0 {
		t.Fatalf("writing run exit = %d, stderr:\n%s", code, stderr.String())
	}

	code := run(t.Context(), append([]string{"-check"}, dirs...), &stdout, &stderr)
	want := "26 seat transcript(s) up to date\n25 replay fixture(s) up to date\n" +
		"5 sanma replay fixture(s) up to date\n"
	if code != 0 || stdout.String() != want {
		t.Errorf("check run exit = %d, stdout %q, stderr:\n%s", code, stdout.String(), stderr.String())
	}
}
