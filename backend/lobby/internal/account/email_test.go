package account_test

import (
	"fmt"
	"net/http"
	"regexp"
	"strings"
	"testing"
	"time"

	"github.com/google/go-cmp/cmp"

	"github.com/MahjongRepository/ronin/backend/lobby/internal/lobbytest"
)

func emailCode(t *testing.T, received lobbytest.ReceivedMail) string {
	t.Helper()
	code := regexp.MustCompile(`\d{6}`).FindString(received.Text)
	if code == "" || !strings.Contains(received.Subject, code) {
		t.Fatalf("email %+v carries no code in its subject and text", received)
	}

	return code
}

func wrongCode(code string) string {
	if code == "000000" {
		return "000001"
	}

	return "000000"
}

func emailState(email any, confirmed, codeSent bool) map[string]any {
	return map[string]any{"has_account": true, "email": email, "confirmed": confirmed, "code_sent": codeSent}
}

func checkEmailState(t *testing.T, c *lobbytest.Client, step string, want map[string]any) {
	t.Helper()
	if diff := cmp.Diff(want, c.Get("/api/lobby/email", nil).JSON(t)); diff != "" {
		t.Errorf("email %s (-want +got):\n%s", step, diff)
	}
}

func outcomeOf(t *testing.T, answer lobbytest.Response) string {
	t.Helper()
	return fmt.Sprint(answer.Status, " ", answer.JSON(t)["error"])
}

func TestRegister_WhenAnEmailIsGiven_ShouldSignInUnconfirmedAndMailACodeThatConfirmsIt(t *testing.T) {
	mails := lobbytest.NewMailServer(t)
	l := lobbytest.New(t, lobbytest.Options{SMTP: mails.Config})
	c := l.NewClient(t)
	c.SetCookie("lang", "ru")
	fields := map[string]string{
		"username": "mail_user", "password": "mail-password", "confirm_password": "mail-password", "email": "not-an-email",
	}
	refused := c.PostJSON("/api/lobby/auth/register", fields).JSON(t)
	if refused["code"] != "email_invalid" || refused["field"] != "email" {
		t.Errorf("register with a broken email answered %v, want email_invalid on the email field", refused)
	}

	fields["email"] = "player@example.com"
	if answer := c.PostJSON("/api/lobby/auth/register", fields); answer.Status != http.StatusOK {
		t.Fatalf("register with an email = %d %s, want 200", answer.Status, answer.Body)
	}

	received := mails.Next(t)
	if received.To != "<player@example.com>" || !strings.Contains(received.Text, "восстановления пароля") {
		t.Errorf("registration email = %+v, want a Russian one to player@example.com", received)
	}

	code := emailCode(t, received)
	deadline := time.Now().Add(5 * time.Second)
	for c.Get("/api/lobby/email", nil).JSON(t)["code_sent"] != true {
		if time.Now().After(deadline) {
			t.Fatal("the registration's code was never saved")
		}
		time.Sleep(5 * time.Millisecond)
	}
	checkEmailState(t, c, "after the registration", emailState("player@example.com", false, true))

	c.PostJSON("/api/lobby/email/confirm", map[string]string{"code": code})
	checkEmailState(t, c, "after the code", emailState("player@example.com", true, false))
}

func TestEmailCode_WhenGuessedOrExpired_ShouldStopWorking(t *testing.T) {
	mails := lobbytest.NewMailServer(t)
	start := time.Unix(1_800_000_000, 0)
	l := lobbytest.New(t, lobbytest.Options{SMTP: mails.Config, Start: start})
	c := l.NewClient(t)
	c.Register("guesser", "guesser-password")
	send := func() string {
		t.Helper()
		if sent := c.PostJSON("/api/lobby/email", map[string]string{"email": "player@example.com"}); sent.Status != http.StatusOK {
			t.Fatalf("send a code = %d %s, want 200", sent.Status, sent.Body)
		}

		return emailCode(t, mails.Next(t))
	}
	confirm := func(code string) string {
		t.Helper()
		return outcomeOf(t, c.PostJSON("/api/lobby/email/confirm", map[string]string{"code": code}))
	}

	code := send()
	var got []string
	for range 5 {
		got = append(got, confirm(wrongCode(code)))
	}
	got = append(got, confirm(code))
	wrong, expired := "400 email_code_wrong", "400 email_code_expired"
	if diff := cmp.Diff([]string{wrong, wrong, wrong, wrong, expired, expired}, got); diff != "" {
		t.Errorf("five wrong codes, then the right one (-want +got):\n%s", diff)
	}

	code = send()
	l.Clock.Set(start.Add(day))
	if late := confirm(code); late != expired {
		t.Errorf("a code a day old answered %s, want %s", late, expired)
	}

	checkEmailState(t, c, "after the refused codes", emailState("player@example.com", false, false))
}

func TestSetEmail_WhenTheSendFails_ShouldKeepTheConfirmedAddressUntilAnotherIsSent(t *testing.T) {
	mails := lobbytest.NewMailServer(t)
	l := lobbytest.New(t, lobbytest.Options{SMTP: mails.Config})
	c := l.NewClient(t)
	c.Register("mover", "mover-password")
	c.PostJSON("/api/lobby/email", map[string]string{"email": "old@example.com"})
	c.PostJSON("/api/lobby/email/confirm", map[string]string{"code": emailCode(t, mails.Next(t))})

	failed := outcomeOf(t, c.PostJSON("/api/lobby/email", map[string]string{"email": "typo@refused.example"}))
	if failed != "502 email_not_sent" {
		t.Errorf("a refused recipient answered %s, want 502 email_not_sent", failed)
	}
	checkEmailState(t, c, "after the failed send", emailState("old@example.com", true, false))

	c.PostJSON("/api/lobby/email", map[string]string{"email": "new@example.com"})
	checkEmailState(t, c, "after the change", emailState("new@example.com", false, true))

	c.PostJSON("/api/lobby/email/remove", map[string]string{})
	checkEmailState(t, c, "after the removal", emailState(nil, false, false))
}

func TestSetEmail_WhenOneAddressIsAskedForRepeatedly_ShouldStopMailingIt(t *testing.T) {
	mails := lobbytest.NewMailServer(t)
	l := lobbytest.New(t, lobbytest.Options{SMTP: mails.Config})
	last := ""
	for i := range 6 {
		c := l.NewClient(t)
		c.Register(fmt.Sprintf("sender_%d", i), "sender-password")
		address := "victim@example.com"
		if i%2 == 1 {
			address = "Victim@Example.com"
		}
		last = outcomeOf(t, c.PostJSON("/api/lobby/email", map[string]string{"email": address}))
	}

	if last != "429 email_rate_limited" || mails.Waiting() != 5 {
		t.Errorf("the sixth account answered %s with %d emails sent, want 429 email_rate_limited with 5", last, mails.Waiting())
	}
}

func TestEmail_WhenTheCallerUsesAnAPIKey_ShouldRefuse(t *testing.T) {
	l := lobbytest.New(t, lobbytest.Options{})
	c := l.NewClient(t)
	c.Register("token_owner", "owner-password")
	token, _ := c.PostJSON("/api/lobby/api-token", map[string]any{}).JSON(t)["token"].(string)

	program := l.NewClient(t)
	header := http.Header{"X-Api-Key": {token}, "X-Csrf-Token": {program.CSRFToken()}}
	read := outcomeOf(t, program.Get("/api/lobby/email", header))
	written := outcomeOf(t, program.Do(http.MethodPost, "/api/lobby/email", header, []byte(`{"email": "program@example.com"}`)))
	if want := "403 session_required"; read != want || written != want {
		t.Errorf("an API token read the email with %s and set it with %s, want %s", read, written, want)
	}
}
