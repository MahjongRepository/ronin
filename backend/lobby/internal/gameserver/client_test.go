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

func TestCreateGame_WhenSendingTheCommittedCreation_ShouldSendItsRequestAndAcceptItsResponse(t *testing.T) {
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
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, readErr := io.ReadAll(r.Body)
		sent <- body
		if readErr != nil {
			http.Error(w, readErr.Error(), http.StatusInternalServerError)
			return
		}

		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(exchange.Response.Status)
		_, _ = w.Write(exchange.Response.Body)
	}))
	t.Cleanup(srv.Close)

	err = gameserver.New(srv.URL, "secret", slog.New(slog.DiscardHandler)).CreateGame(t.Context(), game)
	if err != nil {
		t.Fatalf("CreateGame answered with %s's response = %v, want nil", createGamePath, err)
	}

	if diff := cmp.Diff(decodeJSON(t, exchange.Request), decodeJSON(t, <-sent)); diff != "" {
		t.Errorf("request body differs from %s's (-committed +sent):\n%s", createGamePath, diff)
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
