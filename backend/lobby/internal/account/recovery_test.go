package account_test

import (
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
	c.PostJSON("/api/lobby/email/confirm", map[string]string{"username": username, "code": emailCode(t, mails.Next(t))})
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
	link := regexp.MustCompile(regexp.QuoteMeta(lobbytest.AllowedOrigin) + `/reset-password#(\S+)`).FindStringSubmatch(received.Text)
	if link == nil {
		t.Fatalf("email %+v carries no reset link", received)
	}

	if !strings.Contains(received.HTML, `href="`+link[0]+`"`) {
		t.Errorf("the HTML of %+v does not link to %s", received, link[0])
	}

	return link[1]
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

func TestResetPassword_WhenTheLinkIsOldOrTheEmailWasRemoved_ShouldRefuse(t *testing.T) {
	mails := lobbytest.NewMailServer(t)
	start := time.Unix(1_800_000_000, 0)
	l := lobbytest.New(t, lobbytest.Options{SMTP: mails.Config, Start: start})
	c := registerWithConfirmedEmail(t, l, mails, "forgetful", "player@example.com")
	askForResetLink(t, l, "player@example.com")
	late := resetToken(t, mails.Next(t))
	l.Clock.Set(start.Add(time.Hour))
	askForResetLink(t, l, "player@example.com")
	removed := resetToken(t, mails.Next(t))
	c.PostJSON("/api/lobby/email/remove", map[string]string{"username": "forgetful"})

	for name, token := range map[string]string{"an hour old": late, "to a removed email": removed} {
		if got := resetPassword(t, l.NewClient(t), token); got != "400 reset_link_expired" {
			t.Errorf("a link %s answered %s, want 400 reset_link_expired", name, got)
		}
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
