package account_test

import (
	"database/sql"
	"net/http"
	"regexp"
	"strings"
	"testing"
	"time"

	"github.com/MahjongRepository/ronin/backend/lobby/internal/lobbytest"
)

func registerWithConfirmedEmail(t *testing.T, l *lobbytest.Lobby, mails *lobbytest.MailServer, username, email string) *lobbytest.Client {
	t.Helper()
	c := l.NewClient(t)
	c.Register(username, "old-password")
	c.PostJSON("/api/lobby/email", map[string]string{"username": username, "email": email})
	confirmEmail(t, c, mails.Next(t))
	checkEmailState(t, c, "of "+username, emailState(username, email, true, false))
	return c
}

func askForResetLink(t *testing.T, l *lobbytest.Lobby, email string) {
	t.Helper()
	asked := l.NewClient(t).PostJSON("/api/lobby/auth/forgot-password", map[string]string{"email": email})
	if asked.Status != http.StatusOK || asked.Body != "{}" {
		t.Errorf("forgot password for %s = %d %s, want 200 {}", email, asked.Status, asked.Body)
	}
}

func resetToken(t *testing.T, received lobbytest.ReceivedMail) string {
	t.Helper()
	return linkToken(t, received, "/reset-password")
}

func resetPassword(t *testing.T, c *lobbytest.Client, token string) string {
	t.Helper()
	return outcomeOf(t, c.PostJSON("/api/lobby/auth/reset-password",
		map[string]string{"token": token, "password": "new-password", "confirm_password": "new-password"}))
}

func TestResetPassword_WhenTheLinkIsUsed_ShouldChangeThePasswordOnceAndEndEveryOtherSession(t *testing.T) {
	mails := lobbytest.NewMailServer(t)
	l := lobbytest.New(t, lobbytest.Options{SMTP: mails.Config})
	old := registerWithConfirmedEmail(t, l, mails, "forgetful", "player@example.com")
	askForResetLink(t, l, "Player@example.com")
	first := resetToken(t, mails.Next(t))
	askForResetLink(t, l, "player@example.com")
	second := resetToken(t, mails.Next(t))

	feed, status := old.Dial("/ws/lobby", http.Header{"Origin": {lobbytest.AllowedOrigin}})
	if feed == nil {
		t.Fatalf("lobby feed handshake = %d, want an upgrade", status)
	}

	for _, first := range []string{"rooms", "ranked_waiting"} {
		if got := lobbytest.ReadJSON(t, feed)["type"]; got != first {
			t.Fatalf("lobby feed opened with %v, want %s", got, first)
		}
	}

	token, _ := old.PostJSON("/api/lobby/api-token", map[string]any{}).JSON(t)["token"].(string)

	c := l.NewClient(t)
	if got := resetPassword(t, c, first); got != "200 <nil>" {
		t.Fatalf("reset by the link answered %s, want 200", got)
	}

	if c.Get("/api/lobby/session", nil).JSON(t)["user"] == nil {
		t.Error("the reset did not sign the player in")
	}
	if user := old.Get("/api/lobby/session", nil).JSON(t)["user"]; user != nil {
		t.Errorf("the session from before the reset is still %v", user)
	}
	if code := lobbytest.ReadClose(t, feed); code != 4001 {
		t.Errorf("the old session's socket closed with %d, want 4001", code)
	}
	if status := l.NewClient(t).Get("/api/lobby/api-token", http.Header{"X-Api-Key": {token}}).Status; status != http.StatusUnauthorized {
		t.Errorf("the API token from before the reset answered %d, want 401", status)
	}
	if status := l.NewClient(t).Login("forgetful", "old-password").Status; status != http.StatusBadRequest {
		t.Errorf("login with the old password = %d, want 400", status)
	}
	if status := l.NewClient(t).Login("forgetful", "new-password").Status; status != http.StatusOK {
		t.Errorf("login with the new password = %d, want 200", status)
	}

	for _, token := range []string{first, second} {
		if got := resetPassword(t, l.NewClient(t), token); got != "400 reset_link_expired" {
			t.Errorf("a link after the reset answered %s, want 400 reset_link_expired", got)
		}
	}
}

func TestResetPassword_WhenTheLinkIsOldOrTheEmailWasReplaced_ShouldRefuse(t *testing.T) {
	mails := lobbytest.NewMailServer(t)
	start := time.Unix(1_800_000_000, 0)
	l := lobbytest.New(t, lobbytest.Options{SMTP: mails.Config, Start: start})
	c := registerWithConfirmedEmail(t, l, mails, "forgetful", "player@example.com")
	expired := "400 reset_link_expired"
	askForResetLink(t, l, "player@example.com")
	late := resetToken(t, mails.Next(t))
	l.Clock.Set(start.Add(time.Hour))
	if got := resetPassword(t, l.NewClient(t), late); got != expired {
		t.Errorf("a link an hour old answered %s, want %s", got, expired)
	}

	askForResetLink(t, l, "player@example.com")
	replaced := resetToken(t, mails.Next(t))
	for _, address := range [...]string{"other@example.com", "player@example.com"} {
		c.PostJSON("/api/lobby/email", map[string]string{"username": "forgetful", "email": address, "password": "old-password"})
		confirmEmail(t, c, mailTo(t, mails, address))
		if got := resetPassword(t, l.NewClient(t), replaced); got != expired {
			t.Errorf("a link from before the change to %s answered %s, want %s", address, got, expired)
		}
	}
}

func mailTo(t *testing.T, mails *lobbytest.MailServer, address string) lobbytest.ReceivedMail {
	t.Helper()
	for {
		if received := mails.Next(t); received.To == "<"+address+">" && strings.Contains(received.Text, "/confirm-email#") {
			return received
		}
	}
}

func TestForgotPassword_WhenAccountsShareAnAddress_ShouldMailOneEmailWithALinkForEach(t *testing.T) {
	mails := lobbytest.NewMailServer(t)
	l := lobbytest.New(t, lobbytest.Options{SMTP: mails.Config})
	usernames := []string{"first_name", "second_name"}
	for _, username := range usernames {
		registerWithConfirmedEmail(t, l, mails, username, "shared@example.com")
	}

	askForResetLink(t, l, "shared@example.com")

	received := mails.Next(t)
	tokens := regexp.MustCompile(`/reset-password#(\S+)`).FindAllStringSubmatch(received.Text, -1)
	if len(tokens) != len(usernames) {
		t.Fatalf("the recovery email holds %d links, want one for each account:\n%s", len(tokens), received.Text)
	}
	for _, token := range tokens {
		if got := resetPassword(t, l.NewClient(t), token[1]); got != "200 <nil>" {
			t.Errorf("a reset by one of the links answered %s, want 200", got)
		}
	}
	for _, username := range usernames {
		if status := l.NewClient(t).Login(username, "new-password").Status; status != http.StatusOK {
			t.Errorf("login of %s with the new password = %d, want 200", username, status)
		}
	}
}

func TestLogin_WhenAResetReplacesThePasswordDuringTheCheck_ShouldRefuse(t *testing.T) {
	l := lobbytest.New(t, lobbytest.Options{})
	l.NewClient(t).Register("overlapped", "old-password")
	c := l.NewClient(t)
	csrf := c.CSRFToken()

	answered := make(chan lobbytest.Response, 1)
	err := l.DB.Write(t.Context(), func(tx *sql.Tx) error {
		go func() {
			answered <- c.Do(http.MethodPost, "/api/lobby/auth/login", http.Header{"X-Csrf-Token": {csrf}},
				[]byte(`{"username": "overlapped", "password": "old-password"}`))
		}()
		time.Sleep(50 * time.Millisecond)
		_, err := tx.ExecContext(t.Context(), "UPDATE players SET password_hash = 'replaced'")
		return err
	})
	if err != nil {
		t.Fatal(err)
	}

	if got := outcomeOf(t, <-answered); got != "400 auth_error" {
		t.Errorf("the overlapped login answered %s, want 400 auth_error", got)
	}
}

func TestForgotPassword_WhenTheEmailIsUnknownOrUnconfirmed_ShouldAnswerTheSameAndMailNothing(t *testing.T) {
	mails := lobbytest.NewMailServer(t)
	l := lobbytest.New(t, lobbytest.Options{SMTP: mails.Config})
	registerWithConfirmedEmail(t, l, mails, "confirmed", "confirmed@example.com")
	unconfirmed := l.NewClient(t)
	unconfirmed.Register("unconfirmed", "old-password")
	unconfirmed.PostJSON("/api/lobby/email", map[string]string{"username": "unconfirmed", "email": "unconfirmed@example.com"})
	mails.Next(t)

	askForResetLink(t, l, "nobody@example.com")
	askForResetLink(t, l, "unconfirmed@example.com")
	askForResetLink(t, l, "confirmed@example.com")

	if received := mails.Next(t); received.To != "<confirmed@example.com>" {
		t.Errorf("the first recovery email went to %s, want only the confirmed address", received.To)
	}
}
