package main

import (
	"cmp"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"net/mail"
	"net/url"
	"runtime/debug"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/MahjongRepository/ronin/backend/internal/logfile"
	"github.com/MahjongRepository/ronin/backend/lobby/internal/app"
)

const (
	defaultVersion           = "dev"
	shortCommitChars         = 7
	defaultBcryptRounds      = 12
	minBcryptRounds          = 4
	maxBcryptRounds          = 31
	defaultTournamentPollSec = 3
	defaultPlayingGamesSec   = 5
	defaultSMTPPort          = 587
)

var errMissing = errors.New("required")

func loadConfig(getenv func(string) string) (app.Config, error) {
	for _, name := range [...]string{
		"LOBBY_ALLOWED_HOSTS", "LOBBY_GAME_SERVER_URL", "LOBBY_GAME_SERVER_WS_URL", "LOBBY_REPLAY_DIR",
		"LOBBY_METRICS_DB_PATH", "LOBBY_WS_ALLOWED_ORIGIN", "AUTH_INTERNAL_API_SECRET", "AUTH_DATABASE_PATH",
	} {
		if getenv(name) == "" {
			return app.Config{}, fmt.Errorf("%s: %w", name, errMissing)
		}
	}

	cfg := app.Config{
		ReplayDir:         getenv("LOBBY_REPLAY_DIR"),
		MetricsDBPath:     getenv("LOBBY_METRICS_DB_PATH"),
		WSAllowedOrigin:   getenv("LOBBY_WS_ALLOWED_ORIGIN"),
		InternalAPISecret: getenv("AUTH_INTERNAL_API_SECRET"),
		DatabasePath:      getenv("AUTH_DATABASE_PATH"),
		SessionCookie:     cmp.Or(getenv("AUTH_SESSION_COOKIE"), "session_id"),
		LogDir:            getenv("LOBBY_LOG_DIR"),
		StaticDir:         cmp.Or(getenv("LOBBY_STATIC_DIR"), "frontend/lobby/public"),
		AssetsDir:         cmp.Or(getenv("LOBBY_ASSETS_DIR"), "frontend/lobby/dist"),
		ViteDevURL:        getenv("LOBBY_VITE_DEV_URL"),
		GameClientURL:     cmp.Or(getenv("LOBBY_GAME_CLIENT_URL"), "/play"),
		GameClientV2Dir:   cmp.Or(getenv("LOBBY_GAME_CLIENT_V2_DIR"), "frontend/game_v2/dist"),
		Version:           cmp.Or(getenv("APP_VERSION"), defaultVersion),
		Commit:            cmp.Or(getenv("GIT_COMMIT"), buildCommit()),
	}

	var err error
	cfg.AllowedHosts, err = stringListOf(getenv("LOBBY_ALLOWED_HOSTS"))
	if err == nil && len(cfg.AllowedHosts) == 0 {
		err = errEmptyList
	}
	if err != nil {
		return app.Config{}, fmt.Errorf("LOBBY_ALLOWED_HOSTS: %w", err)
	}

	cfg.CORSOrigins, err = stringListOf(getenv("LOBBY_CORS_ORIGINS"))
	if err != nil {
		return app.Config{}, fmt.Errorf("LOBBY_CORS_ORIGINS: %w", err)
	}

	err = loadURLs(getenv, &cfg)
	if err != nil {
		return app.Config{}, err
	}

	err = loadNumbers(getenv, &cfg)
	if err != nil {
		return app.Config{}, err
	}

	err = loadSMTP(getenv, &cfg)
	if err != nil {
		return app.Config{}, err
	}

	cfg.LogLevel, err = logfile.ParseLevel(getenv("LOG_LEVEL"))
	if err != nil {
		return app.Config{}, fmt.Errorf("LOG_LEVEL: %w", err)
	}

	cfg.LogJSON, err = logfile.IsJSONFormat(getenv("LOG_FORMAT"))
	if err != nil {
		return app.Config{}, fmt.Errorf("LOG_FORMAT: %w", err)
	}

	return cfg, nil
}

func loadURLs(getenv func(string) string, cfg *app.Config) error {
	var err error
	cfg.GameServerURL, err = originOf(getenv("LOBBY_GAME_SERVER_URL"), "http", "https")
	if err != nil {
		return fmt.Errorf("LOBBY_GAME_SERVER_URL: %w", err)
	}

	cfg.GameServerWSURL, err = originOf(getenv("LOBBY_GAME_SERVER_WS_URL"), "ws", "wss")
	if err != nil {
		return fmt.Errorf("LOBBY_GAME_SERVER_WS_URL: %w", err)
	}

	if dev := getenv("LOBBY_GAME_CLIENT_V2_DEV_URL"); dev != "" {
		cfg.GameClientV2DevURL, err = originOf(dev, "http", "https")
		if err != nil {
			return fmt.Errorf("LOBBY_GAME_CLIENT_V2_DEV_URL: %w", err)
		}
	}

	return nil
}

func loadNumbers(getenv func(string) string, cfg *app.Config) error {
	var err error
	cfg.TournamentGamePollInterval, err = secondsOf(getenv("LOBBY_TOURNAMENT_GAME_POLL_INTERVAL"), defaultTournamentPollSec)
	if err != nil {
		return fmt.Errorf("LOBBY_TOURNAMENT_GAME_POLL_INTERVAL: %w", err)
	}

	cfg.PlayingGamesPollInterval, err = secondsOf(getenv("LOBBY_PLAYING_GAMES_POLL_INTERVAL"), defaultPlayingGamesSec)
	if err != nil {
		return fmt.Errorf("LOBBY_PLAYING_GAMES_POLL_INTERVAL: %w", err)
	}

	cfg.CookieSecure = true
	if value := getenv("AUTH_COOKIE_SECURE"); value != "" {
		cfg.CookieSecure, err = strconv.ParseBool(strings.TrimSpace(value))
		if err != nil {
			return fmt.Errorf("AUTH_COOKIE_SECURE: %w", errBool)
		}
	}

	cfg.BcryptRounds, err = bcryptRoundsOf(getenv("AUTH_BCRYPT_ROUNDS"))
	if err != nil {
		return fmt.Errorf("AUTH_BCRYPT_ROUNDS: %w", err)
	}

	return nil
}

// loadSMTP leaves the SMTP settings empty only for a development build without a host, which logs its emails.
func loadSMTP(getenv func(string) string, cfg *app.Config) error {
	host := getenv("LOBBY_SMTP_HOST")
	if host == "" {
		if cfg.DevMode() {
			return nil
		}

		return fmt.Errorf("LOBBY_SMTP_HOST: %w", errMissing)
	}

	from, err := mail.ParseAddress(getenv("LOBBY_SMTP_FROM"))
	if err != nil {
		return fmt.Errorf("LOBBY_SMTP_FROM: %w", err)
	}

	port, err := portOf(getenv("LOBBY_SMTP_PORT"), defaultSMTPPort)
	if err != nil {
		return fmt.Errorf("LOBBY_SMTP_PORT: %w", err)
	}

	cfg.SMTP.Host = host
	cfg.SMTP.Port = port
	cfg.SMTP.Username = getenv("LOBBY_SMTP_USERNAME")
	cfg.SMTP.Password = getenv("LOBBY_SMTP_PASSWORD")
	cfg.SMTP.From = *from
	return nil
}

var errPort = errors.New("must be a number from 1 to 65535")

func portOf(value string, fallback int) (int, error) {
	if value == "" {
		return fallback, nil
	}

	port, err := strconv.Atoi(strings.TrimSpace(value))
	if err != nil || port < 1 || port > 65535 {
		return 0, errPort
	}

	return port, nil
}

func buildCommit() string {
	info, ok := debug.ReadBuildInfo()
	if !ok {
		return defaultVersion
	}

	for _, setting := range info.Settings {
		if setting.Key == "vcs.revision" && setting.Value != "" {
			return setting.Value[:min(shortCommitChars, len(setting.Value))]
		}
	}

	return defaultVersion
}

var (
	errStringList = errors.New("must be a JSON array of strings or a comma-separated list")
	errEmptyList  = errors.New("must name at least one entry")
)

func stringListOf(value string) ([]string, error) {
	trimmed := strings.TrimSpace(value)
	if strings.HasPrefix(trimmed, "[") {
		var list []string
		err := json.Unmarshal([]byte(trimmed), &list)
		if err != nil {
			return nil, errStringList
		}

		return list, nil
	}

	var list []string
	for item := range strings.SplitSeq(trimmed, ",") {
		if item = strings.TrimSpace(item); item != "" {
			list = append(list, item)
		}
	}

	return list, nil
}

var errOrigin = errors.New("must be a bare origin: scheme, host and optional port, without credentials, path, query or fragment")

func originOf(value string, schemes ...string) (string, error) {
	u, err := url.Parse(strings.TrimSpace(value))
	if err != nil {
		return "", fmt.Errorf("%w: %q", errOrigin, value)
	}

	switch {
	case !slices.Contains(schemes, u.Scheme),
		u.Hostname() == "",
		strings.ContainsAny(u.Host, " \t\r\n"),
		u.User != nil,
		u.Path != "" && u.Path != "/",
		u.RawQuery != "" || u.ForceQuery || u.Fragment != "":
		return "", fmt.Errorf("%w (scheme one of %s): %q", errOrigin, strings.Join(schemes, ", "), value)
	}

	if port := u.Port(); port != "" {
		n, portErr := strconv.Atoi(port)
		if portErr != nil || n > 65535 {
			return "", fmt.Errorf("%w: port must be a number from 0 to 65535: %q", errOrigin, value)
		}
	}

	return u.Scheme + "://" + u.Host, nil
}

var errSeconds = errors.New("must be a number of seconds above 0")

func secondsOf(value string, fallback float64) (time.Duration, error) {
	seconds := fallback
	if value != "" {
		var err error
		seconds, err = strconv.ParseFloat(strings.TrimSpace(value), 64)
		if err != nil {
			return 0, errSeconds
		}
	}

	nanoseconds := seconds * float64(time.Second)
	if math.IsNaN(nanoseconds) || nanoseconds < 1 || nanoseconds >= math.MaxInt64 {
		return 0, errSeconds
	}

	return time.Duration(nanoseconds), nil
}

var errBool = errors.New("must be true or false")

var errBcryptRounds = fmt.Errorf("must be an integer from %d to %d", minBcryptRounds, maxBcryptRounds)

func bcryptRoundsOf(value string) (int, error) {
	if value == "" {
		return defaultBcryptRounds, nil
	}

	n, err := strconv.Atoi(strings.TrimSpace(value))
	if err != nil || n < minBcryptRounds || n > maxBcryptRounds {
		return 0, errBcryptRounds
	}

	return n, nil
}
