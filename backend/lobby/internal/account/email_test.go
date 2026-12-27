package account_test

import (
	"database/sql"
	"fmt"
	"net/http"
	"regexp"
	"strings"
	"testing"
	"time"

	"github.com/google/go-cmp/cmp"

	"github.com/MahjongRepository/ronin/backend/lobby/internal/db"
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

func TestEmail_WhenItIsConfirmed_ShouldChangeOnlyWithThePasswordAndTellTheOldAddress(t *testing.T) {
	mails := lobbytest.NewMailServer(t)
	l := lobbytest.New(t, lobbytest.Options{SMTP: mails.Config})
	c := registerWithConfirmedEmail(t, l, mails, "mover", "old@example.com")
	set := func(address, password string) string {
		t.Helper()
		return outcomeOf(t, c.PostJSON("/api/lobby/email",
			map[string]string{"username": "mover", "email": address, "password": password}))
	}
	remove := func(address, password string) string {
		t.Helper()
		return outcomeOf(t, c.PostJSON("/api/lobby/email/remove",
			map[string]string{"username": "mover", "email": address, "password": password}))
	}

	refused := []string{set("new@example.com", ""), remove("old@example.com", "guess"), set("typo@refused.example", "old-password")}
	if diff := cmp.Diff([]string{"400 wrong_password", "400 wrong_password", "502 email_not_sent"}, refused); diff != "" {
		t.Errorf("changes without the password or a working address (-want +got):\n%s", diff)
	}
	checkEmailState(t, c, "after the refused changes", emailState("mover", "old@example.com", true, false))

	if got := set("new@example.com", "old-password"); got != "200 <nil>" {
		t.Fatalf("the change with the password answered %s, want 200", got)
	}
	checkEmailState(t, c, "after the change", emailState("mover", "new@example.com", false, true))
	link, notice := mails.Next(t), mails.Next(t)
	if link.To != "<new@example.com>" || notice.To != "<old@example.com>" {
		t.Errorf("the change mailed %s, then %s, want the new address, then the old one", link.To, notice.To)
	}

	confirmEmail(t, c, link)
	remove("old@example.com", "old-password")
	checkEmailState(t, c, "after the removal of the address an old page shows", emailState("mover", "new@example.com", true, false))

	for range 2 {
		remove("new@example.com", "guess")
	}
	if got := remove("new@example.com", "old-password"); got != "429 password_rate_limited" {
		t.Errorf("a sixth password within a minute answered %s, want 429 password_rate_limited", got)
	}
}

func TestSetEmail_WhenAResetEndsTheSessionDuringTheSend_ShouldKeepTheOldAddress(t *testing.T) {
	mails := lobbytest.NewMailServer(t)
	l := lobbytest.New(t, lobbytest.Options{SMTP: mails.Config})
	c := registerWithConfirmedEmail(t, l, mails, "mover", "old@example.com")
	csrf := c.CSRFToken()

	answered := make(chan lobbytest.Response, 1)
	err := db.Write(t.Context(), l.DB, func(tx *sql.Tx) error {
		go func() {
			answered <- c.Do(http.MethodPost, "/api/lobby/email", http.Header{"X-Csrf-Token": {csrf}},
				[]byte(`{"username": "mover", "email": "intruder@example.com", "password": "old-password"}`))
		}()
		mails.Next(t)
		_, err := tx.ExecContext(t.Context(), "DELETE FROM sessions")
		return err
	})
	if err != nil {
		t.Fatal(err)
	}

	if answer := <-answered; answer.Status != http.StatusUnauthorized {
		t.Errorf("the change answered %d %s, want 401", answer.Status, answer.Body)
	}
	c.Login("mover", "old-password")
	checkEmailState(t, c, "after the ended session's change", emailState("mover", "old@example.com", true, false))
}

func TestEmail_WhenAMailboxOrAClientIsMailedRepeatedly_ShouldRefuseTheNextSendButNotARecovery(t *testing.T) {
	mails := lobbytest.NewMailServer(t)
	l := lobbytest.New(t, lobbytest.Options{SMTP: mails.Config})
	for i := range 5 {
		fields := map[string]string{
			"username": fmt.Sprintf("sender_%d", i), "password": "sender-password", "confirm_password": "sender-password",
			"email": fmt.Sprintf("victim+%d@example.com", i),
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
		t.Errorf("a sixth email to one mailbox answered %s, want %s", got, limited)
	}

	for i := range 4 {
		if got := send(fmt.Sprintf("player%d@example.com", i)); got != "200 <nil>" {
			t.Errorf("email %d to a new address answered %s, want 200", i, got)
		}
	}
	if got := send("one.more@example.com"); got != limited {
		t.Errorf("an eleventh email from one client answered %s, want %s", got, limited)
	}

	victim := l.NewClient(t)
	header := http.Header{"X-Csrf-Token": {victim.CSRFToken()}, "X-Forwarded-For": {"203.0.113.7"}}
	recoverAt := func(address string) int {
		t.Helper()
		return victim.Do(http.MethodPost, "/api/lobby/auth/forgot-password", header, []byte(`{"email": "`+address+`"}`)).Status
	}
	for i := range 4 {
		recoverAt(fmt.Sprintf("victim+%d@example.com", i))
	}
	var recoveries []int
	for range 6 {
		recoveries = append(recoveries, recoverAt("victim@example.com"))
	}
	if diff := cmp.Diff([]int{200, 200, 200, 200, 200, 429}, recoveries); diff != "" {
		t.Errorf("recoveries of the mailed address (-want +got):\n%s", diff)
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
