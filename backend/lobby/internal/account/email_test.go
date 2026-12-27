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

func linkToken(t *testing.T, received lobbytest.ReceivedMail, page string) string {
	t.Helper()
	link := regexp.MustCompile(regexp.QuoteMeta(lobbytest.AllowedOrigin+page) + `#(\S+)`).FindStringSubmatch(received.Text)
	if link == nil || !strings.Contains(received.HTML, `href="`+link[0]+`"`) {
		t.Fatalf("email %+v does not link to %s in its text and HTML", received, page)
	}

	return link[1]
}

func confirmEmail(t *testing.T, c *lobbytest.Client, received lobbytest.ReceivedMail) string {
	t.Helper()
	return outcomeOf(t, c.PostJSON("/api/lobby/email/confirm", map[string]string{"token": linkToken(t, received, "/confirm-email")}))
}

func emailState(username string, email any, confirmed, linkSent bool) map[string]any {
	return map[string]any{"has_account": true, "username": username, "email": email, "confirmed": confirmed, "link_sent": linkSent}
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

func TestRegister_WhenAnEmailIsGiven_ShouldSignInUnconfirmedAndMailALinkThatConfirmsIt(t *testing.T) {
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

	deadline := time.Now().Add(5 * time.Second)
	for c.Get("/api/lobby/email", nil).JSON(t)["link_sent"] != true {
		if time.Now().After(deadline) {
			t.Fatal("the registration's link was never saved")
		}
		time.Sleep(5 * time.Millisecond)
	}
	checkEmailState(t, c, "after the registration", emailState("mail_user", "player@example.com", false, true))

	for _, opened := range [...]string{"first", "second"} {
		if got := confirmEmail(t, l.NewClient(t), received); got != "200 <nil>" {
			t.Errorf("the link opened the %s time, without a session, answered %s, want 200", opened, got)
		}
	}
	checkEmailState(t, c, "after the link", emailState("mail_user", "player@example.com", true, false))
}

func TestConfirmEmail_WhenTheLinkIsOldOrReplaced_ShouldRefuse(t *testing.T) {
	mails := lobbytest.NewMailServer(t)
	start := time.Unix(1_800_000_000, 0)
	l := lobbytest.New(t, lobbytest.Options{SMTP: mails.Config, Start: start})
	c := l.NewClient(t)
	c.Register("mover", "mover-password")
	send := func(address string) lobbytest.ReceivedMail {
		t.Helper()
		c.PostJSON("/api/lobby/email", map[string]string{"username": "mover", "email": address})
		return mails.Next(t)
	}

	replaced := send("old@example.com")
	late := send("new@example.com")
	expired := "400 email_link_expired"
	if got := confirmEmail(t, c, replaced); got != expired {
		t.Errorf("the link to a replaced address answered %s, want %s", got, expired)
	}

	l.Clock.Set(start.Add(day))
	if got := confirmEmail(t, c, late); got != expired {
		t.Errorf("a link a day old answered %s, want %s", got, expired)
	}
	checkEmailState(t, c, "after the refused links", emailState("mover", "new@example.com", false, false))
}

func TestSetEmail_WhenTheSendFails_ShouldKeepTheConfirmedAddressUntilAnotherIsSent(t *testing.T) {
	mails := lobbytest.NewMailServer(t)
	l := lobbytest.New(t, lobbytest.Options{SMTP: mails.Config})
	c := l.NewClient(t)
	c.Register("mover", "mover-password")
	c.PostJSON("/api/lobby/email", map[string]string{"username": "mover", "email": "old@example.com"})
	confirmEmail(t, c, mails.Next(t))

	failed := outcomeOf(t, c.PostJSON("/api/lobby/email", map[string]string{"username": "mover", "email": "typo@refused.example"}))
	if failed != "502 email_not_sent" {
		t.Errorf("a refused recipient answered %s, want 502 email_not_sent", failed)
	}
	checkEmailState(t, c, "after the failed send", emailState("mover", "old@example.com", true, false))

	c.PostJSON("/api/lobby/email", map[string]string{"username": "mover", "email": "new@example.com"})
	checkEmailState(t, c, "after the change", emailState("mover", "new@example.com", false, true))

	c.PostJSON("/api/lobby/email/remove", map[string]string{"username": "mover"})
	checkEmailState(t, c, "after the removal", emailState("mover", nil, false, false))
}

func TestEmail_WhenAnAddressOrAClientIsMailedRepeatedly_ShouldRefuseTheNextSend(t *testing.T) {
	mails := lobbytest.NewMailServer(t)
	l := lobbytest.New(t, lobbytest.Options{SMTP: mails.Config})
	for i := range 5 {
		fields := map[string]string{
			"username": fmt.Sprintf("sender_%d", i), "password": "sender-password", "confirm_password": "sender-password",
			"email": "victim@example.com",
		}
		if answer := l.NewClient(t).PostJSON("/api/lobby/auth/register", fields); answer.Status != http.StatusOK {
			t.Fatalf("register %d = %d %s, want 200", i, answer.Status, answer.Body)
		}
	}

	c := l.NewClient(t)
	c.Register("last_sender", "sender-password")
	send := func(address string) string {
		t.Helper()
		return outcomeOf(t, c.PostJSON("/api/lobby/email", map[string]string{"username": "last_sender", "email": address}))
	}

	limited := "429 email_rate_limited"
	if got := send("Victim@Example.com"); got != limited {
		t.Errorf("a sixth email to one address answered %s, want %s", got, limited)
	}

	for i := range 4 {
		if got := send(fmt.Sprintf("player%d@example.com", i)); got != "200 <nil>" {
			t.Errorf("email %d to a new address answered %s, want 200", i, got)
		}
	}
	if got := send("one.more@example.com"); got != limited {
		t.Errorf("an eleventh email from one client answered %s, want %s", got, limited)
	}
}

func TestEmail_WhenThePageWasOpenedForAnotherAccount_ShouldRefuseToChangeIt(t *testing.T) {
	mails := lobbytest.NewMailServer(t)
	l := lobbytest.New(t, lobbytest.Options{SMTP: mails.Config})
	c := l.NewClient(t)
	c.Register("alice", "alice-password")
	c.Register("bobby", "bobby-password")
	c.PostJSON("/api/lobby/email", map[string]string{"username": "bobby", "email": "bobby@example.com"})

	removed := outcomeOf(t, c.PostJSON("/api/lobby/email/remove", map[string]string{"username": "alice"}))
	if removed != "409 account_changed" {
		t.Errorf("a removal for the previous account answered %s, want 409 account_changed", removed)
	}
	checkEmailState(t, c, "after the refused removal", emailState("bobby", "bobby@example.com", false, true))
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
