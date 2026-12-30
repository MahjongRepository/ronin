package gameserver_test

import (
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"testing"

	"github.com/google/go-cmp/cmp"

	"github.com/MahjongRepository/ronin/backend/lobby/internal/gameserver"
)

const createGamePath = "../../../internal/testdata/create_game.json"

type committedAnswer struct {
	Status int             `json:"status"`
	Body   json.RawMessage `json:"body"`
}

func TestClient_WhenPlayingTheCommittedCreation_ShouldSendItsRequestAndReadItsAnswers(t *testing.T) {
	content, err := os.ReadFile(createGamePath)
	if err != nil {
		t.Fatalf("read %s: %v", createGamePath, err)
	}

	var exchange struct {
		Request         json.RawMessage `json:"request"`
		SanmaRequest    json.RawMessage `json:"sanma_request"`
		BotsRequest     json.RawMessage `json:"bots_request"`
		TestPlayRequest json.RawMessage `json:"test_play_request"`
		RankedRequest   json.RawMessage `json:"ranked_request"`
		Response        committedAnswer `json:"response"`
		SanmaResponse   committedAnswer `json:"sanma_response"`
		GameSession     struct {
			UserID string          `json:"user_id"`
			Status int             `json:"status"`
			Body   json.RawMessage `json:"body"`
		} `json:"game_session"`
	}
	err = json.Unmarshal(content, &exchange)
	if err != nil {
		t.Fatalf("decode %s: %v", createGamePath, err)
	}

	sent := make(chan []byte, 1)
	answers := make(chan committedAnswer, 1)
	mux := http.NewServeMux()
	mux.HandleFunc("GET /players/{id}/game-session", func(w http.ResponseWriter, r *http.Request) {
		if r.PathValue("id") != exchange.GameSession.UserID {
			http.NotFound(w, r)
			return
		}

		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(exchange.GameSession.Status)
		_, _ = w.Write(exchange.GameSession.Body)
	})
	mux.HandleFunc("POST /games", func(w http.ResponseWriter, r *http.Request) {
		body, readErr := io.ReadAll(r.Body)
		sent <- body
		if readErr != nil {
			http.Error(w, readErr.Error(), http.StatusInternalServerError)
			return
		}

		w.Header().Set("Content-Type", "application/json")
		created := <-answers
		w.WriteHeader(created.Status)
		_, _ = w.Write(created.Body)
	})
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer secret" {
			t.Errorf("%s %s Authorization = %q, want the bearer secret", r.Method, r.URL.Path, r.Header.Get("Authorization"))
			http.Error(w, "unauthorized", http.StatusUnauthorized)
			return
		}

		mux.ServeHTTP(w, r)
	}))
	t.Cleanup(srv.Close)

	client := gameserver.New(srv.URL, "secret", slog.New(slog.DiscardHandler))
	for _, creation := range []struct {
		request  json.RawMessage
		answer   committedAnswer
		botNames []string
	}{
		{exchange.Request, exchange.Response, []string{"ai-easy-1", "ai-easy-2"}},
		{exchange.SanmaRequest, exchange.SanmaResponse, []string{"ai-easy-1"}},
		{exchange.BotsRequest, exchange.Response, []string{"ai-easy-1", "ai-easy-2"}},
		{exchange.TestPlayRequest, exchange.Response, nil},
		{exchange.RankedRequest, exchange.Response, []string{"ai-easy-1", "ai-easy-2"}},
	} {
		request := creation.request
		answers <- creation.answer
		var game gameserver.NewGame
		err = json.Unmarshal(request, &game)
		if err != nil {
			t.Fatalf("decode %s into NewGame: %v", request, err)
		}

		names, createErr := client.CreateGame(t.Context(), game)
		if createErr != nil || !cmp.Equal(names, creation.botNames) {
			t.Fatalf("CreateGame answered with %s's response = %v, %v, want %v", createGamePath, names, createErr, creation.botNames)
		}

		if diff := cmp.Diff(decodeJSON(t, request), decodeJSON(t, <-sent)); diff != "" {
			t.Errorf("request body differs from %s's (-committed +sent):\n%s", createGamePath, diff)
		}
	}

	seat, err := client.SeatOf(t.Context(), exchange.GameSession.UserID)
	if err != nil {
		t.Fatalf("SeatOf answered with %s's game session = %v, want nil", createGamePath, err)
	}
	read, err := json.Marshal(seat)
	if err != nil {
		t.Fatalf("encode the seat: %v", err)
	}
	if diff := cmp.Diff(decodeJSON(t, exchange.GameSession.Body), decodeJSON(t, read)); diff != "" {
		t.Errorf("seat differs from %s's game session (-committed +read):\n%s", createGamePath, diff)
	}
}

func TestHandAnalysis_WhenTheHandIsASanmaOne_ShouldAskTheGameServerInThatMode(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = io.WriteString(w, r.URL.Query().Get("mode"))
	}))
	t.Cleanup(srv.Close)

	client := gameserver.New(srv.URL, "secret", slog.New(slog.DiscardHandler))
	asked, err := client.HandAnalysis(t.Context(), "19m", gameserver.Sanma)
	if err != nil || string(asked) != "sanma" {
		t.Errorf("HandAnalysis asked for mode %q, %v, want sanma", asked, err)
	}
}

func decodeJSON(t *testing.T, raw []byte) any {
	t.Helper()
	var value any
	err := json.Unmarshal(raw, &value)
	if err != nil {
		t.Fatalf("decode %s: %v", raw, err)
	}

	return value
}
