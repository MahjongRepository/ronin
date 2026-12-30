package store_test

import (
	"bytes"
	"database/sql"
	"errors"
	"testing"

	"github.com/google/go-cmp/cmp"

	"github.com/MahjongRepository/ronin/backend/game/internal/store"
)

func checkNoLiveRows(t *testing.T, path, gameID string) {
	t.Helper()
	conn, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatalf("open %s: %v", path, err)
	}
	defer closeChecked(t, conn)

	var games, steps int
	err = conn.QueryRowContext(t.Context(), "SELECT (SELECT COUNT(*) FROM live_games WHERE game_id = ?1), "+
		"(SELECT COUNT(*) FROM live_game_steps WHERE game_id = ?1)", gameID).Scan(&games, &steps)
	if err != nil || games != 0 || steps != 0 {
		t.Errorf("%s keeps %d live game rows and %d steps, %v; want none", gameID, games, steps, err)
	}
}

func TestLiveGames_WhenOneOfTwoSavedGamesFinishes_ShouldReturnTheOtherUntilTheSweepClosesIt(t *testing.T) {
	db, path := openDB(t, &bytes.Buffer{})
	ctx := t.Context()
	finished := fixtureStart("game-finished", fixtureStartedAt)
	playing := fixtureStart("game-playing", fixtureStartedAt)
	saved := store.LiveGame{GameID: playing.GameID, Build: "build", Start: []byte("start"), State: []byte("state 0")}
	err := errors.Join(
		db.RecordStart(ctx, finished),
		db.RecordStart(ctx, playing),
		db.SaveLiveGame(ctx, store.LiveGame{GameID: finished.GameID, Build: "build", Start: []byte("s"), State: []byte("s")}),
		db.SaveLiveGame(ctx, saved),
		db.AppendLiveGame(ctx, finished.GameID, 0, [][]byte{[]byte("begin")}, []byte("s")),
		db.AppendLiveGame(ctx, playing.GameID, 0, [][]byte{[]byte("begin"), []byte("act 1")}, []byte("state 1")),
		db.AppendLiveGame(ctx, playing.GameID, 2, [][]byte{[]byte("act 2")}, []byte("state 2")),
		db.AppendLiveGame(ctx, playing.GameID, 3, nil, []byte("state 3")),
		recordCompleted(ctx, db, finished, fixtureEndedAt, fixtureResult),
	)
	if err != nil {
		t.Fatalf("save and finish: %v", err)
	}

	checkNoLiveRows(t, path, finished.GameID)

	saved.State = []byte("state 3")
	want := []store.SavedGame{{LiveGame: saved, Steps: [][]byte{[]byte("begin"), []byte("act 1"), []byte("act 2")}}}
	live, err := db.LiveGames(ctx, "build")
	if err != nil {
		t.Fatalf("LiveGames: %v", err)
	}
	if diff := cmp.Diff(want, live); diff != "" {
		t.Errorf("live games differ (-want +got):\n%s", diff)
	}

	otherBuild, err := db.LiveGames(ctx, "another build")
	if err != nil || len(otherBuild) != 0 {
		t.Errorf("LiveGames of another build = %v, %v, want none", otherBuild, err)
	}

	closed, err := db.CloseUnfinished(ctx, fixtureEndedAt, []string{playing.GameID})
	if err != nil || closed != 0 || rowOf(t, path, playing.GameID).EndedAt != nil {
		t.Errorf("CloseUnfinished except the live game = %d, %v, want its row left open", closed, err)
	}

	closed, err = db.CloseUnfinished(ctx, fixtureEndedAt, nil)
	if err != nil || closed != 1 || rowOf(t, path, playing.GameID).EndedAt == nil {
		t.Errorf("CloseUnfinished = %d, %v, want the live game's row closed", closed, err)
	}
	checkNoLiveRows(t, path, playing.GameID)
}
