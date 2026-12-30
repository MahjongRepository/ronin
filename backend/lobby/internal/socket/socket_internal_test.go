package socket

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/coder/websocket"

	"github.com/MahjongRepository/ronin/backend/lobby/internal/account"
)

func TestConnRevoke_WhenAMessageAndACloseAreQueued_ShouldSendOnlyTheRevocation(t *testing.T) {
	c := newConn(&account.Principal{}, slog.New(slog.DiscardHandler))
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		ws, err := websocket.Accept(w, r, nil)
		if err != nil {
			t.Errorf("accept: %v", err)
			return
		}

		c.ws, c.ctx = ws, context.WithoutCancel(r.Context())
		c.Send([]byte(`{"type":"queued"}`))
		c.Close(websocket.StatusNormalClosure, "")
		c.revoke()
		c.write()
	}))
	defer srv.Close()

	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	defer cancel()
	client, upgrade, err := websocket.Dial(ctx, srv.URL, nil)
	if upgrade != nil && upgrade.Body != nil {
		_ = upgrade.Body.Close()
	}
	if err != nil {
		t.Fatalf("dial: %v", err)
	}
	defer func() { _ = client.CloseNow() }()

	_, message, err := client.Read(ctx)
	closed, ok := errors.AsType[websocket.CloseError](err)
	if want := (websocket.CloseError{Code: 4001, Reason: "credential_revoked"}); !ok || closed != want {
		t.Errorf("first read = %q, %v, want the close %v", message, err, want)
	}
	if got := c.EndStatus(); got != StatusRevoked {
		t.Errorf("end status = %d, want %d", got, StatusRevoked)
	}
}

func TestConn_WhenAHelperPanics_ShouldLoseOnlyItsOwnConnection(t *testing.T) {
	c := newConn(&account.Principal{}, slog.New(slog.DiscardHandler))
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		ws, err := websocket.Accept(w, r, nil)
		if err != nil {
			t.Errorf("accept: %v", err)
			return
		}

		c.ws, c.ctx = ws, context.WithoutCancel(r.Context())
		c.dropOnPanic("reader", func() { panic("a fault in one helper") })
	}))
	defer srv.Close()

	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	defer cancel()
	client, upgrade, err := websocket.Dial(ctx, srv.URL, nil)
	if upgrade != nil && upgrade.Body != nil {
		_ = upgrade.Body.Close()
	}
	if err != nil {
		t.Fatalf("dial: %v", err)
	}
	defer func() { _ = client.CloseNow() }()

	_, _, err = client.Read(ctx)
	if err == nil || ctx.Err() != nil {
		t.Errorf("read after the panic = %v, want the dropped connection", err)
	}
}
