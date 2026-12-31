package store_test

import (
	"bytes"
	"errors"
	"log/slog"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/google/go-cmp/cmp"

	"github.com/MahjongRepository/ronin/backend/game/internal/store"
)

func TestLiveGames_ShouldReturnOnlyTheAskedGamesOfTheBuildAndDropTheRest(t *testing.T) {
	ctx := t.Context()
	live, err := store.OpenLiveGames(ctx, filepath.Join(t.TempDir(), "live.db"), slog.New(slog.DiscardHandler))
	if err != nil {
		t.Fatalf("OpenLiveGames: %v", err)
	}
	defer closeChecked(t, live)

	const playing, finished, ofAnotherBuild = "game-playing", "game-finished", "game-of-another-build"
	saved := store.LiveGame{GameID: playing, Build: "build", Start: []byte("start"), State: []byte("state 0")}
	err = errors.Join(
		live.Save(ctx, store.LiveGame{GameID: finished, Build: "build", Start: []byte("s"), State: []byte("s")}),
		live.Save(ctx, store.LiveGame{GameID: ofAnotherBuild, Build: "another build", Start: []byte("s"), State: []byte("s")}),
		live.Save(ctx, saved),
		live.Append(ctx, finished, 0, [][]byte{[]byte("begin")}, []byte("s")),
		live.Append(ctx, playing, 0, [][]byte{[]byte("begin"), []byte("act 1")}, []byte("state 1")),
		live.Append(ctx, playing, 2, [][]byte{[]byte("act 2")}, []byte("state 2")),
		live.Append(ctx, playing, 3, nil, []byte("state 3")),
	)
	if err != nil {
		t.Fatalf("save: %v", err)
	}

	saved.State = []byte("state 3")
	want := []store.SavedGame{{LiveGame: saved, Steps: [][]byte{[]byte("begin"), []byte("act 1"), []byte("act 2")}}}
	got, err := live.Saved(ctx, "build", []string{playing, ofAnotherBuild})
	if err != nil {
		t.Fatalf("Saved: %v", err)
	}
	if diff := cmp.Diff(want, got); diff != "" {
		t.Errorf("saved games differ (-want +got):\n%s", diff)
	}

	err = live.DropExcept(ctx, []string{playing})
	if err != nil {
		t.Fatalf("DropExcept: %v", err)
	}

	var kept []string
	for _, build := range []string{"build", "another build"} {
		games, readErr := live.Saved(ctx, build, []string{playing, finished, ofAnotherBuild})
		if readErr != nil {
			t.Fatalf("Saved: %v", readErr)
		}
		for _, game := range games {
			kept = append(kept, game.GameID)
		}
	}
	if diff := cmp.Diff([]string{playing}, kept); diff != "" {
		t.Errorf("games left after DropExcept differ (-want +got):\n%s", diff)
	}
}

func TestLiveGames_WhenFlushedInTheBackground_ShouldReachTheFileThatOutlivesAPowerCut(t *testing.T) {
	ctx := t.Context()
	path := filepath.Join(t.TempDir(), "live.db")
	live, err := store.OpenLiveGames(ctx, path, slog.New(slog.DiscardHandler))
	if err != nil {
		t.Fatalf("OpenLiveGames: %v", err)
	}
	defer closeChecked(t, live)
	defer live.FlushEvery(ctx, time.Millisecond)()

	step := []byte("a step to find in the file")
	err = errors.Join(
		live.Save(ctx, store.LiveGame{GameID: "game", Build: "build", Start: []byte("s"), State: []byte("s")}),
		live.Append(ctx, "game", 0, [][]byte{step}, []byte("s")),
	)
	if err != nil {
		t.Fatalf("save: %v", err)
	}

	for deadline := time.Now().Add(5 * time.Second); ; time.Sleep(time.Millisecond) {
		content, readErr := os.ReadFile(path)
		if readErr != nil {
			t.Fatal(readErr)
		}
		if bytes.Contains(content, step) {
			return
		}
		if time.Now().After(deadline) {
			t.Fatal("the step stayed in the write-ahead log")
		}
	}
}
