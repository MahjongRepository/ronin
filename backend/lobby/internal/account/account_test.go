package account_test

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/google/go-cmp/cmp"

	"github.com/MahjongRepository/ronin/backend/lobby/internal/account"
	"github.com/MahjongRepository/ronin/backend/lobby/internal/lobbytest"
)

const day = 24 * time.Hour

type fixtureSecrets struct {
	CreatedAt float64 `json:"created_at"`
	Human     struct {
		Password     string `json:"password"`
		APIToken     string `json:"api_token"`
		SessionToken string `json:"session_token"`
	} `json:"human"`
	Bot struct {
		APIKey string `json:"api_key"`
	} `json:"bot"`
	Guest struct {
		SessionToken string `json:"session_token"`
	} `json:"guest"`
}

func TestCredentials_WhenTheDataCameFromPython_ShouldStillAuthenticateAfterMigration(t *testing.T) {
	var secrets fixtureSecrets
	raw, err := os.ReadFile(filepath.Join("..", "db", "testdata", "python_lobby_secrets.json"))
	if err != nil {
		t.Fatal(err)
	}
	if err = json.Unmarshal(raw, &secrets); err != nil {
		t.Fatal(err)
	}

	path := filepath.Join(t.TempDir(), "python.db")
	loadDump(t, path, filepath.Join("..", "db", "testdata", "python_lobby.sql"))
	l := lobbytest.New(t, lobbytest.Options{
		DatabasePath: path,
		Start:        time.Unix(int64(secrets.CreatedAt), 0).Add(time.Minute),
	})

	login := l.NewClient(t).Login("fixture_human", secrets.Human.Password)
	if login.Status != http.StatusOK {
		t.Errorf("login with the Python password = %d %s, want 200", login.Status, login.Body)
	}

	human := map[string]any{"username": "fixture_human", "is_guest": false, "character": float64(1), "has_new_achievements": true}
	cases := []struct {
		name   string
		cookie string
		apiKey string
		want   map[string]any
	}{
		{name: "human session cookie", cookie: secrets.Human.SessionToken, want: human},
		{
			name: "guest session cookie", cookie: secrets.Guest.SessionToken,
			want: map[string]any{"username": "Nanashi-2407", "is_guest": true, "character": nil},
		},
		{
			name: "bot API key", apiKey: secrets.Bot.APIKey,
			want: map[string]any{"username": "ai-fixture-bot", "is_guest": false, "character": nil},
		},
		{name: "human API token", apiKey: secrets.Human.APIToken, want: human},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			c := l.NewClient(t)
			if tc.cookie != "" {
				c.SetCookie("session_id", tc.cookie)
			}

			header := http.Header{}
			if tc.apiKey != "" {
				header.Set("X-API-Key", tc.apiKey)
			}

			got := c.Get("/api/lobby/session", header).JSON(t)["user"]
			if diff := cmp.Diff(tc.want, got); diff != "" {
				t.Errorf("session user (-want +got):\n%s", diff)
			}
		})
	}
}

func TestSession_WhenRead_ShouldSlideOnlyPastOneDayAndNeverBeyondTheCap(t *testing.T) {
	start := time.Unix(1_800_000_000, 0)
	l := lobbytest.New(t, lobbytest.Options{Start: start})
	c := l.NewClient(t)
	c.Register("slider", "slider-password")

	steps := []struct {
		at            time.Duration
		authenticated bool
		lifetime      time.Duration
	}{
		{at: 12 * time.Hour, authenticated: true, lifetime: 30 * day},
		{at: 2 * day, authenticated: true, lifetime: 32 * day},
		{at: 2*day + 12*time.Hour, authenticated: true, lifetime: 32 * day},
		{at: 31 * day, authenticated: true, lifetime: 61 * day},
		{at: 60 * day, authenticated: true, lifetime: 90 * day},
		{at: 89 * day, authenticated: true, lifetime: 90 * day},
		{at: 90 * day, authenticated: false, lifetime: 90 * day},
	}
	for _, step := range steps {
		l.Clock.Set(start.Add(step.at))
		user := c.Get("/api/lobby/session", nil).JSON(t)["user"]

		var lifetime float64
		err := l.DB.QueryRowContext(t.Context(), "SELECT expires_at - created_at FROM sessions").Scan(&lifetime)
		if err != nil {
			t.Fatal(err)
		}

		got := fmt.Sprintf("authenticated %t, lifetime %s", user != nil, time.Duration(lifetime)*time.Second)
		want := fmt.Sprintf("authenticated %t, lifetime %s", step.authenticated, step.lifetime)
		if got != want {
			t.Errorf("read at +%s: %s, want %s", step.at, got, want)
		}
	}
}

func TestGuestLogin_WhenOnlyTheFirstAndLastNamesAreFree_ShouldGiveEachOnceThenRefuse(t *testing.T) {
	l := lobbytest.New(t, lobbytest.Options{})
	_, err := l.DB.ExecContext(t.Context(),
		"WITH RECURSIVE held(n) AS (SELECT 1001 UNION ALL SELECT n + 1 FROM held WHERE n < 9998) "+
			"INSERT INTO sessions (token_hash, user_id, username, is_guest, created_at, expires_at) "+
			"SELECT 'held-' || n, 'held-' || n, 'Nanashi-' || n, 1, 0, 1e12 FROM held")
	if err != nil {
		t.Fatal(err)
	}

	given := map[string]bool{}
	for range 2 {
		c := l.NewClient(t)
		c.LoginAsGuest()
		user, _ := c.Get("/api/lobby/session", nil).JSON(t)["user"].(map[string]any)
		name, _ := user["username"].(string)
		given[name] = true
	}
	if diff := cmp.Diff(map[string]bool{"Nanashi-1000": true, "Nanashi-9999": true}, given); diff != "" {
		t.Errorf("guest names (-want +got):\n%s", diff)
	}

	refused := l.NewClient(t).PostJSON("/api/lobby/auth/guest", map[string]string{})
	if refused.Status != http.StatusInternalServerError {
		t.Errorf("guest login with every name held = %d %s, want 500", refused.Status, refused.Body)
	}
}

func TestCSRF_WhenTheTokenIsMissingOrWrong_ShouldRefuseBeforeAnySideEffect(t *testing.T) {
	l := lobbytest.New(t, lobbytest.Options{DevMode: true})
	c := l.NewClient(t)
	password := strings.Repeat("p", 72)
	c.Register("csrf_user", password)
	c.CSRFToken()
	c.Get("/api/lobby/session", nil)

	sideEffects := "SELECT (SELECT count(*) FROM players), (SELECT count(*) FROM sessions), " +
		"(SELECT api_key_hash IS NULL AND character IS NULL FROM players WHERE username = 'csrf_user'), " +
		"(SELECT count(*) FROM achievement_marks WHERE length(seen) > 0 OR learn_completed IS NOT NULL) + " +
		"(SELECT count(*) FROM player_emails)"
	jsonPost := func(path, body string) func(http.Header) lobbytest.Response {
		return func(header http.Header) lobbytest.Response {
			header.Set("Content-Type", "application/json")
			return c.Do(http.MethodPost, path, header, []byte(body))
		}
	}
	cases := []struct {
		name string
		send func(http.Header) lobbytest.Response
		form bool
	}{
		{name: "register", send: jsonPost("/api/lobby/auth/register",
			`{"username": "intruder", "password": "intruder-pw", "confirm_password": "intruder-pw"}`)},
		{name: "login", send: jsonPost("/api/lobby/auth/login", `{"username": "csrf_user", "password": "`+password+`"}`)},
		{name: "confirm email", send: jsonPost("/api/lobby/email/confirm", `{"token": "guess"}`)},
		{name: "forgot password", send: jsonPost("/api/lobby/auth/forgot-password", `{"email": "player@example.com"}`)},
		{name: "reset password", send: jsonPost("/api/lobby/auth/reset-password",
			`{"token": "guess", "password": "intruder-pw", "confirm_password": "intruder-pw"}`)},
		{name: "guest", send: jsonPost("/api/lobby/auth/guest", `{}`)},
		{name: "api token", send: jsonPost("/api/lobby/api-token", `{}`)},
		{name: "character", send: jsonPost("/api/lobby/character", `{"character": 2}`)},
		{name: "email", send: jsonPost("/api/lobby/email", `{"email": "intruder@example.com"}`)},
		{name: "achievements seen", send: jsonPost("/api/lobby/achievements/seen", `{"ids": [5001]}`)},
		{name: "learn progress", send: jsonPost("/api/lobby/learn/progress", `{"completed": ["how-to-win"]}`)},
		{name: "logout", form: true, send: func(header http.Header) lobbytest.Response {
			header.Set("Content-Type", "application/x-www-form-urlencoded")
			header.Set("Accept", "text/html")
			return c.Do(http.MethodPost, "/logout", header, []byte("csrf_token="+header.Get("X-Csrf-Token")))
		}},
	}
	for _, tc := range cases {
		for _, token := range []string{"", "wrong-token"} {
			t.Run(fmt.Sprintf("%s with %q", tc.name, token), func(t *testing.T) {
				before := query(t, l.DB, sideEffects)
				header := http.Header{}
				if token != "" {
					header.Set("X-Csrf-Token", token)
				}

				answer := tc.send(header)
				if answer.Status != http.StatusForbidden {
					t.Errorf("status = %d %s, want 403", answer.Status, answer.Body)
				}

				if !tc.form {
					got := answer.JSON(t)
					if got["error"] != "csrf_invalid" || got["csrf_token"] != c.Cookie("csrf_token") {
						t.Errorf("answer = %v, want csrf_invalid with the cookie's token", got)
					}
				}

				if diff := cmp.Diff(before, query(t, l.DB, sideEffects)); diff != "" {
					t.Errorf("side effects (-before +after):\n%s", diff)
				}
			})
		}
	}

	before := query(t, l.DB, sideEffects)
	trailing := jsonPost("/api/lobby/character", `{"character": 2}}`)(http.Header{"X-Csrf-Token": {c.CSRFToken()}})
	overlong := l.NewClient(t).Login("csrf_user", password+"x")
	got := fmt.Sprint(trailing.Status, " ", trailing.JSON(t)["error"], ", ", overlong.Status, " ", overlong.JSON(t)["code"])
	if got != "400 invalid_body, 400 wrong_credentials" {
		t.Errorf("trailing JSON and an overlong password answered %s, want 400 invalid_body, 400 wrong_credentials", got)
	}

	if diff := cmp.Diff(before, query(t, l.DB, sideEffects)); diff != "" {
		t.Errorf("side effects of the refused bodies (-before +after):\n%s", diff)
	}

	if c.Get("/api/lobby/session", nil).JSON(t)["user"] == nil {
		t.Error("the session ended though every logout was refused")
	}
}

func TestPolicies_WhenTheCallerLacksTheCredential_ShouldRefuseWithoutServing(t *testing.T) {
	l := lobbytest.New(t, lobbytest.Options{})
	served := func(w http.ResponseWriter, _ *http.Request, _ *account.Principal) {
		_, _ = w.Write([]byte("served"))
	}
	router := l.App.Router()
	router.ProtectedHTML("GET /probe/protected-html", served)
	router.ProtectedJSON("GET /probe/protected-json", served)
	router.APIKeyJSON("GET /probe/api-key", served)
	router.AdminHTML("GET /probe/admin-html", served)
	router.AdminJSON("GET /probe/admin-json", served)

	guest := l.NewClient(t)
	guest.LoginAsGuest()
	human := l.NewClient(t)
	human.Register("plain_human", "human-password")
	humanToken, _ := human.PostJSON("/api/lobby/api-token", map[string]any{}).JSON(t)["token"].(string)
	admin := l.NewClient(t)
	admin.Register("the_admin", "admin-password")
	l.MakeAdmin(t, "the_admin")
	botKey := l.CreateBot(t, "ai-probe")

	callers := []struct {
		name   string
		client *lobbytest.Client
		apiKey string
	}{
		{name: "anonymous", client: l.NewClient(t)},
		{name: "guest", client: guest},
		{name: "human", client: human},
		{name: "human token", client: l.NewClient(t), apiKey: humanToken},
		{name: "bot key", client: l.NewClient(t), apiKey: botKey},
		{name: "admin", client: admin},
	}
	loginRedirect := "303 /login?next=%2Fprobe%2Fprotected-html%3Fx%3D1"
	want := map[string][]string{
		"/probe/protected-html?x=1": {loginRedirect, "served", "served", "served", "served", "served"},
		"/probe/protected-json":     {"401", "served", "served", "served", "served", "served"},
		"/probe/api-key":            {"401", "401", "401", "served", "served", "401"},
		"/probe/admin-html":         {"303 /login?next=%2Fprobe%2Fadmin-html", "404", "404", "404", "404", "served"},
		"/probe/admin-json":         {"401", "404", "404", "404", "404", "served"},
	}
	got := map[string][]string{}
	for path := range want {
		for _, caller := range callers {
			header := http.Header{}
			if caller.apiKey != "" {
				header.Set("X-API-Key", caller.apiKey)
			}

			answer := caller.client.Get(path, header)
			outcome := fmt.Sprint(answer.Status)
			switch {
			case answer.Status == http.StatusOK && answer.Body == "served":
				outcome = "served"
			case answer.Status == http.StatusSeeOther:
				outcome += " " + answer.Header.Get("Location")
			}

			got[path] = append(got[path], outcome)
		}
	}
	if diff := cmp.Diff(want, got); diff != "" {
		t.Errorf("outcome per caller %v (-want +got):\n%s", callers, diff)
	}

	nexts := map[string]string{"//evil": "/", `/\evil`: "/", "https://x": "/", "/ok?a=1": "/ok?a=1"}
	for next, wantNext := range nexts {
		answer := l.NewClient(t).PostJSON("/api/lobby/auth/login",
			map[string]string{"username": "plain_human", "password": "human-password", "next": next})
		if gotNext := answer.JSON(t)["next"]; gotNext != wantNext {
			t.Errorf("login next %q answered %v, want %q", next, gotNext, wantNext)
		}
	}
}

func loadDump(t *testing.T, path, dumpPath string) {
	t.Helper()
	dump, err := os.ReadFile(dumpPath)
	if err != nil {
		t.Fatal(err)
	}

	conn, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = conn.Close() }()

	if _, err = conn.ExecContext(t.Context(), string(dump)); err != nil {
		t.Fatalf("load %s: %v", dumpPath, err)
	}
}

func query(t *testing.T, conn *sql.DB, q string) []any {
	t.Helper()
	var players, sessions, seen int
	var untouched bool
	if err := conn.QueryRowContext(t.Context(), q).Scan(&players, &sessions, &untouched, &seen); err != nil {
		t.Fatalf("%s: %v", q, err)
	}

	return []any{players, sessions, untouched, seen}
}
