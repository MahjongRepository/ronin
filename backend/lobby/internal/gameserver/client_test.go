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

func TestClient_WhenPlayingTheCommittedCreation_ShouldSendItsRequestAndReadItsAnswers(t *testing.T) {
	content, err := os.ReadFile(createGamePath)
	if err != nil {
		t.Fatalf("read %s: %v", createGamePath, err)
	}

	var exchange struct {
		Request  json.RawMessage `json:"request"`
		Response struct {
			Status int             `json:"status"`
			Body   json.RawMessage `json:"body"`
		} `json:"response"`
		GameSession struct {
			UserID string          `json:"user_id"`
			Status int             `json:"status"`
			Body   json.RawMessage `json:"body"`
		} `json:"game_session"`
	}
	err = json.Unmarshal(content, &exchange)
	if err != nil {
		t.Fatalf("decode %s: %v", createGamePath, err)
	}

	var game gameserver.NewGame
	err = json.Unmarshal(exchange.Request, &game)
	if err != nil {
		t.Fatalf("decode the request into NewGame: %v", err)
	}

	sent := make(chan []byte, 1)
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
		w.WriteHeader(exchange.Response.Status)
		_, _ = w.Write(exchange.Response.Body)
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
	err = client.CreateGame(t.Context(), game)
	if err != nil {
		t.Fatalf("CreateGame answered with %s's response = %v, want nil", createGamePath, err)
	}

	if diff := cmp.Diff(decodeJSON(t, exchange.Request), decodeJSON(t, <-sent)); diff != "" {
		t.Errorf("request body differs from %s's (-committed +sent):\n%s", createGamePath, diff)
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

func decodeJSON(t *testing.T, raw []byte) any {
	t.Helper()
	var value any
	err := json.Unmarshal(raw, &value)
	if err != nil {
		t.Fatalf("decode %s: %v", raw, err)
	}

	return value
}
