package store_test

import (
	"bytes"
	"database/sql"
	"encoding/json"
	"errors"
	"testing"

	"github.com/google/go-cmp/cmp"

	"github.com/MahjongRepository/ronin/backend/game/internal/store"
)

func rankedStart(gameID, gameType string, seats ...store.Player) store.GameStart {
	start := fixtureStart(gameID, fixtureStartedAt)
	start.GameType, start.Seats, start.Ranked = gameType, seats, true
	return start
}

func resultOfPlaces(places ...int) store.Result {
	var result store.Result
	for seat, place := range places {
		result.Placements = append(result.Placements, store.Placement{Seat: seat, Place: place})
	}

	return result
}

func playerRankRows(t *testing.T, path string) map[string]string {
	t.Helper()
	return dataByKey(t, path, "SELECT user_id || ' ' || seats, rank || ' ' || total || ', lasts ' || lasts_in_a_row || "+
		"', solo ' || solo_games || '/' || solo_places || ', people ' || people_games || '/' || people_places FROM player_ranks")
}

func insertPlayerRank(t *testing.T, path, values string) {
	t.Helper()
	conn, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatalf("open %s: %v", path, err)
	}
	defer closeChecked(t, conn)

	_, err = conn.ExecContext(t.Context(), "INSERT INTO player_ranks VALUES ("+values+")")
	if err != nil {
		t.Fatalf("insert the rank %s: %v", values, err)
	}
}

func TestRecordCompleted_WhenARankedGameSeatsAGuestAndABot_ShouldSettleOnlyTheRegisteredPlayersOnce(t *testing.T) {
	db, path := openDB(t, &bytes.Buffer{})
	migrateLobbyAccounts(t, path, map[string]string{"alice": "human", "bob": "human"})
	insertPlayerRank(t, path, "'alice', 4, '1k', 350, 1, 2, 5, 3, 7")

	start := rankedStart("ranked", store.GameTypeHanchan,
		store.Player{Name: "alice", UserID: "alice"}, store.Player{Name: "Nanashi-1", UserID: "guest"},
		store.Player{Name: "ai-easy-1"}, store.Player{Name: "bob", UserID: "bob"})
	err := errors.Join(
		db.RecordStart(t.Context(), start),
		recordCompleted(t.Context(), db, start, fixtureEndedAt, resultOfPlaces(1, 2, 3, 4)),
		recordCompleted(t.Context(), db, start, fixtureEndedAt, resultOfPlaces(4, 3, 2, 1)),
	)
	if err != nil {
		t.Fatalf("record: %v", err)
	}

	wantRows := map[string]string{
		"alice 4": "1d 550, lasts 0, solo 2/5, people 4/8",
		"bob 4":   "2k 0, lasts 1, solo 0/0, people 1/4",
	}
	if diff := cmp.Diff(wantRows, playerRankRows(t, path)); diff != "" {
		t.Errorf("player_ranks differ (-want +got):\n%s", diff)
	}

	var row struct {
		Standings []struct {
			Name string          `json:"name"`
			Rank json.RawMessage `json:"rank"`
		} `json:"standings"`
	}
	err = json.Unmarshal([]byte(rowOf(t, path, start.GameID).Data), &row)
	if err != nil {
		t.Fatalf("decode the row: %v", err)
	}

	stored := map[string]string{}
	for _, standing := range row.Standings {
		stored[standing.Name] = string(standing.Rank)
	}

	wantStored := map[string]string{
		"alice":     `{"before":"1k","total_before":350,"after":"1d","total_after":550}`,
		"Nanashi-1": "",
		"ai-easy-1": "",
		"bob":       `{"before":"2k","total_before":0,"after":"2k","total_after":0}`,
	}
	if diff := cmp.Diff(wantStored, stored); diff != "" {
		t.Errorf("ranks in the row differ (-want +got):\n%s", diff)
	}
}

func TestRecordCompleted_WhenAnAccountPlaysEveryKindOfRankedGame_ShouldShareAProgressByNumberOfPlayers(t *testing.T) {
	db, path := openDB(t, &bytes.Buffer{})
	migrateLobbyAccounts(t, path, map[string]string{"alice": "human"})

	alice, bot := store.Player{Name: "alice", UserID: "alice"}, store.Player{Name: "ai-easy-1"}
	for _, game := range []struct {
		start  store.GameStart
		result store.Result
	}{
		{rankedStart("hanchan", store.GameTypeHanchan, alice, bot, bot, bot), resultOfPlaces(2, 1, 3, 4)},
		{rankedStart("tonpuu", store.GameTypeTonpusen, alice, bot, bot, bot), resultOfPlaces(1, 2, 3, 4)},
		{rankedStart("sanma", store.GameTypeSanmaHanchan, alice, bot, bot), resultOfPlaces(3, 1, 2)},
		{rankedStart("sanma tonpuu", store.GameTypeSanmaTonpusen, alice, bot, bot), resultOfPlaces(1, 2, 3)},
	} {
		err := recordCompleted(t.Context(), db, game.start, fixtureEndedAt, game.result)
		if err != nil {
			t.Fatalf("record %s: %v", game.start.GameID, err)
		}
	}

	want := map[string]string{
		"alice 4": "1k 200, lasts 0, solo 2/3, people 0/0",
		"alice 3": "1k 100, lasts 0, solo 2/4, people 0/0",
	}
	if diff := cmp.Diff(want, playerRankRows(t, path)); diff != "" {
		t.Errorf("player_ranks differ (-want +got):\n%s", diff)
	}
}

func TestRecordFinish_WhenARankedGameHasNoResult_ShouldChangeNoRank(t *testing.T) {
	db, path := openDB(t, &bytes.Buffer{})
	migrateLobbyAccounts(t, path, map[string]string{"alice": "human"})

	alice, bot := store.Player{Name: "alice", UserID: "alice"}, store.Player{Name: "ai-easy-1"}
	err := errors.Join(
		db.RecordAbandoned(t.Context(), rankedStart("abandoned", store.GameTypeHanchan, alice, bot, bot, bot), fixtureEndedAt),
		db.RecordFailed(t.Context(), rankedStart("failed", store.GameTypeHanchan, alice, bot, bot, bot), fixtureEndedAt),
	)
	if err != nil {
		t.Fatalf("record: %v", err)
	}

	if got := playerRankRows(t, path); len(got) != 0 {
		t.Errorf("player_ranks = %v, want none", got)
	}
}
