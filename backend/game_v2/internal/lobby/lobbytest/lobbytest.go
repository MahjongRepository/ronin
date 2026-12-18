package lobbytest

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"io"
	"log/slog"
	"maps"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"net/url"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/coder/websocket"

	"github.com/MahjongRepository/ronin/backend/game_v2/internal/lobby/account"
	"github.com/MahjongRepository/ronin/backend/game_v2/internal/lobby/app"
	"github.com/MahjongRepository/ronin/backend/game_v2/internal/lobby/db"
)

const (
	bcryptTestRounds  = 4
	AllowedOrigin     = "http://127.0.0.1"
	socketReadTimeout = 5 * time.Second
)

type Clock struct {
	mu  sync.Mutex
	now time.Time
}

func (c *Clock) Now() time.Time {
	c.mu.Lock()
	defer c.mu.Unlock()

	return c.now
}

func (c *Clock) Set(now time.Time) {
	c.mu.Lock()
	defer c.mu.Unlock()

	c.now = now
}

type Options struct {
	DatabasePath string
	GameServer   http.Handler
	Start        time.Time
}

type Lobby struct {
	URL        string
	App        *app.App
	DB         *sql.DB
	Clock      *Clock
	GameServer *httptest.Server
}

// New serves a lobby on a temporary database, or on opts.DatabasePath, with its clock at opts.Start
// (now when zero) and a game server answering 404 unless opts.GameServer is set.
func New(t *testing.T, opts Options) *Lobby {
	t.Helper()
	dir := t.TempDir()
	if opts.DatabasePath == "" {
		opts.DatabasePath = filepath.Join(dir, "storage.db")
	}

	if opts.GameServer == nil {
		opts.GameServer = http.NotFoundHandler()
	}

	if opts.Start.IsZero() {
		opts.Start = time.Now()
	}

	gameServer := httptest.NewServer(opts.GameServer)
	t.Cleanup(gameServer.Close)

	clock := &Clock{now: opts.Start}
	missing := filepath.Join(dir, "missing")
	logger := slog.New(slog.DiscardHandler)
	lobby, err := app.New(t.Context(), app.Config{
		AllowedHosts:      []string{"*"},
		GameServerURL:     gameServer.URL,
		GameServerWSURL:   "ws" + strings.TrimPrefix(gameServer.URL, "http"),
		ReplayDir:         filepath.Join(dir, "replays"),
		MetricsDBPath:     filepath.Join(dir, "metrics.db"),
		WSAllowedOrigin:   AllowedOrigin,
		InternalAPISecret: "test-internal-secret",
		DatabasePath:      opts.DatabasePath,
		StaticDir:         missing,
		AssetsDir:         missing,
		GameClientURL:     "/play",
		GameClientV2Dir:   missing,
		BcryptRounds:      bcryptTestRounds,
		Version:           "test",
		Commit:            "test",
		Now:               clock.Now,

		TournamentGamePollInterval: time.Hour,
	}, logger)
	if err != nil {
		t.Fatalf("start the lobby: %v", err)
	}

	server := httptest.NewServer(lobby.Handler())
	runCtx, stop := context.WithCancel(context.WithoutCancel(t.Context()))
	lobby.Run(runCtx)
	t.Cleanup(func() {
		server.Close()
		stop()
		if shutdownErr := lobby.Shutdown(context.WithoutCancel(t.Context())); shutdownErr != nil {
			t.Errorf("shut the lobby down: %v", shutdownErr)
		}
	})

	conn, err := db.Open(t.Context(), opts.DatabasePath, logger)
	if err != nil {
		t.Fatalf("open the lobby's database: %v", err)
	}
	t.Cleanup(func() { _ = conn.Close() })

	return &Lobby{URL: server.URL, App: lobby, DB: conn, Clock: clock, GameServer: gameServer}
}

func (l *Lobby) CreateBot(t *testing.T, name string) (apiKey string) {
	t.Helper()
	apiKey, err := account.IssueBotAPIKey(t.Context(), l.DB, name)
	if err != nil {
		t.Fatalf("create bot %s: %v", name, err)
	}

	return apiKey
}

func (l *Lobby) UserID(t *testing.T, username string) string {
	t.Helper()
	var id string
	if err := l.DB.QueryRowContext(t.Context(), "SELECT id FROM players WHERE username = ?", username).Scan(&id); err != nil {
		t.Fatalf("read the id of %s: %v", username, err)
	}

	return id
}

func (l *Lobby) MakeAdmin(t *testing.T, username string) {
	t.Helper()
	if err := account.SetAdmin(t.Context(), l.DB, username, true); err != nil {
		t.Fatalf("make %s an admin: %v", username, err)
	}
}

type Client struct {
	t    *testing.T
	base *url.URL
	http *http.Client
	jar  http.CookieJar
}

type Response struct {
	Status int
	Header http.Header
	Body   string
}

func (r Response) JSON(t *testing.T) map[string]any {
	t.Helper()
	var body map[string]any
	if err := json.Unmarshal([]byte(r.Body), &body); err != nil {
		t.Fatalf("decode %q: %v", r.Body, err)
	}

	return body
}

// NewClient returns a browser-like client: a cookie jar, redirects not followed.
func (l *Lobby) NewClient(t *testing.T) *Client {
	t.Helper()
	base, err := url.Parse(l.URL)
	if err != nil {
		t.Fatal(err)
	}

	jar, err := cookiejar.New(nil)
	if err != nil {
		t.Fatal(err)
	}

	return &Client{t: t, base: base, jar: jar, http: &http.Client{
		Jar:           jar,
		Timeout:       10 * time.Second,
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}}
}

func (c *Client) Cookie(name string) string {
	for _, cookie := range c.jar.Cookies(c.base) {
		if cookie.Name == name {
			return cookie.Value
		}
	}

	return ""
}

func (c *Client) SetCookie(name, value string) {
	c.jar.SetCookies(c.base, []*http.Cookie{{Name: name, Value: value, Path: "/"}})
}

func (c *Client) CSRFToken() string {
	if token := c.Cookie("csrf_token"); token != "" {
		return token
	}

	c.Get("/login", nil)
	return c.Cookie("csrf_token")
}

func (c *Client) Do(method, path string, header http.Header, body []byte) Response {
	c.t.Helper()
	req, err := http.NewRequestWithContext(c.t.Context(), method, c.base.String()+path, bytes.NewReader(body))
	if err != nil {
		c.t.Fatal(err)
	}

	maps.Copy(req.Header, header)

	resp, err := c.http.Do(req)
	if err != nil {
		c.t.Fatalf("%s %s: %v", method, path, err)
	}
	defer func() { _ = resp.Body.Close() }()

	read, err := io.ReadAll(resp.Body)
	if err != nil {
		c.t.Fatalf("read %s %s: %v", method, path, err)
	}

	return Response{Status: resp.StatusCode, Header: resp.Header, Body: string(read)}
}

func (c *Client) Get(path string, header http.Header) Response {
	c.t.Helper()
	return c.Do(http.MethodGet, path, header, nil)
}

func (c *Client) PostJSON(path string, body any) Response {
	c.t.Helper()
	encoded, err := json.Marshal(body)
	if err != nil {
		c.t.Fatal(err)
	}

	return c.Do(http.MethodPost, path, http.Header{
		"Content-Type": {"application/json"},
		"X-Csrf-Token": {c.CSRFToken()},
	}, encoded)
}

func (c *Client) Register(username, password string) {
	c.t.Helper()
	answer := c.PostJSON("/api/lobby/auth/register", map[string]string{
		"username": username, "password": password, "confirm_password": password,
	})
	if answer.Status != http.StatusOK {
		c.t.Fatalf("register %s: %d %s", username, answer.Status, answer.Body)
	}
}

func (c *Client) Login(username, password string) Response {
	c.t.Helper()
	return c.PostJSON("/api/lobby/auth/login", map[string]string{"username": username, "password": password})
}

func (c *Client) LoginAsGuest() {
	c.t.Helper()
	answer := c.PostJSON("/api/lobby/auth/guest", map[string]string{})
	if answer.Status != http.StatusOK {
		c.t.Fatalf("guest login: %d %s", answer.Status, answer.Body)
	}
}

// Dial opens a lobby socket at path with the client's cookies and header; on a refused handshake it
// answers a nil socket and the handshake's status.
func (c *Client) Dial(path string, header http.Header) (*websocket.Conn, int) {
	c.t.Helper()
	ws, resp, err := websocket.Dial(c.t.Context(), "ws"+strings.TrimPrefix(c.base.String(), "http")+path, &websocket.DialOptions{ //nolint:bodyclose // websocket.Dial closes the response body itself
		HTTPClient: &http.Client{Jar: c.jar},
		HTTPHeader: header,
	})
	if err != nil {
		if resp == nil {
			c.t.Fatalf("dial %s: %v", path, err)
		}

		return nil, resp.StatusCode
	}

	c.t.Cleanup(func() { _ = ws.CloseNow() })
	return ws, http.StatusSwitchingProtocols
}

// ReadJSON reads the socket's next message as a JSON object, failing the test on anything else.
func ReadJSON(t *testing.T, ws *websocket.Conn) map[string]any {
	t.Helper()
	ctx, cancel := context.WithTimeout(t.Context(), socketReadTimeout)
	defer cancel()

	_, data, err := ws.Read(ctx)
	if err != nil {
		t.Fatalf("read a socket message: %v", err)
	}

	var message map[string]any
	if err = json.Unmarshal(data, &message); err != nil {
		t.Fatalf("decode socket message %q: %v", data, err)
	}

	return message
}

// ReadClose reads the socket until its close and answers the close status, -1 when it ended without one.
func ReadClose(t *testing.T, ws *websocket.Conn) websocket.StatusCode {
	t.Helper()
	ctx, cancel := context.WithTimeout(t.Context(), socketReadTimeout)
	defer cancel()

	for {
		_, data, err := ws.Read(ctx)
		if err != nil {
			return websocket.CloseStatus(err)
		}

		t.Errorf("socket message %s before the close, want none", data)
	}
}
