package main

import (
	"bytes"
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"slices"
	"testing"

	"github.com/google/go-cmp/cmp"

	"github.com/MahjongRepository/ronin/backend/game/internal/wire"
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
	dirs := []string{
		"-seat-scenarios", t.TempDir(), "-sanma-seat-scenarios", t.TempDir(),
		"-replays", t.TempDir(), "-sanma-replays", t.TempDir(),
	}
	var stdout, stderr bytes.Buffer
	if code := run(t.Context(), dirs, io.Discard, &stderr); code != 0 {
		t.Fatalf("writing run exit = %d, stderr:\n%s", code, stderr.String())
	}

	code := run(t.Context(), append([]string{"-check"}, dirs...), &stdout, &stderr)
	want := "26 seat transcript(s) up to date\n8 sanma seat transcript(s) up to date\n26 replay fixture(s) up to date\n" +
		"5 sanma replay fixture(s) up to date\n"
	if code != 0 || stdout.String() != want {
		t.Errorf("check run exit = %d, stdout %q, stderr:\n%s", code, stdout.String(), stderr.String())
	}
}

func TestNukiHeldReconnect_WhenTheSeatReconnectsDuringTheHold_ShouldShowTheNorthThenOneDrawOnceTheHoldEnds(t *testing.T) {
	played, err := nukiHeldReconnect(t.Context(), env{logger: slog.New(slog.DiscardHandler)})
	if err != nil {
		t.Fatalf("nukiHeldReconnect error = %v", err)
	}

	var s staging
	north, replacement := wire.Int(s.id(0, "4z").Index()), wire.Int(s.id(0, "9p").Index())
	events := played[0].events
	reconnected := slices.IndexFunc(events, func(e transcriptEvent) bool { return e.label == "reconnected" })
	discarded := slices.IndexFunc(events, func(e transcriptEvent) bool { return e.label == "discarded" })
	if s.err != nil || reconnected < 0 || discarded < 0 {
		t.Fatalf("staging error %v, snapshot at event %d, discard at %d, want both", s.err, reconnected, discarded)
	}

	snapshot, _ := events[reconnected].fields.Get("payload")
	hand, _ := snapshot.(wire.Map).Get(wire.KeyMyTiles)
	if tiles := hand.(wire.Array); len(tiles) != 13 || slices.Contains(tiles, wire.Value(replacement)) {
		t.Errorf("hand in the held snapshot = %v, want 13 tiles without the replacement %d", tiles, replacement)
	}

	states, _ := snapshot.(wire.Map).Get(wire.KeyPlayerStates)
	norths, _ := states.(wire.Array)[played[0].seat].(wire.Map).Get(wire.KeyNukiTiles)
	if diff := cmp.Diff(wire.Value(wire.Array{north}), norths); diff != "" {
		t.Errorf("Norths in the held snapshot differ (-want +got):\n%s", diff)
	}

	following := events[reconnected+1 : discarded]
	if len(following) != 1 {
		t.Fatalf("events between the held snapshot and the discard = %v, want the replacement draw alone", following)
	}

	draw, _ := following[0].fields.Get("payload")
	if !isEvent(draw.(wire.Map), wire.EventDraw) || following[0].at != secs(4)+nukiDiscardHold {
		t.Errorf("event after the held snapshot = %v at %v, want the draw as the hold ends", draw, following[0].at)
	}
}
