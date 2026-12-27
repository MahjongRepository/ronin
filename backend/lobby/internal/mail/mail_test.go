package mail_test

import (
	"log/slog"
	"strings"
	"testing"

	"github.com/MahjongRepository/ronin/backend/lobby/internal/lobbytest"
	"github.com/MahjongRepository/ronin/backend/lobby/internal/mail"
)

func TestSend_WhenTheServerRepeatsARefusedAddress_ShouldKeepItOutOfTheError(t *testing.T) {
	server := lobbytest.NewMailServer(t)
	sender := mail.NewSender(server.Config, slog.New(slog.DiscardHandler))

	err := sender.Send(t.Context(), mail.Message{To: "Player@refused.example", Subject: "Hello", Text: "Hello", HTML: "Hello"})

	if err == nil || !strings.Contains(err.Error(), "no such user") || strings.Contains(strings.ToLower(err.Error()), "player@") {
		t.Errorf("a refused send failed with %q, want the server's answer without the address", err)
	}
}
