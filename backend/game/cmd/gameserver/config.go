package main

import (
	"cmp"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"runtime/debug"
	"strconv"
	"strings"
	"time"

	"github.com/MahjongRepository/ronin/backend/game/internal/server"
	"github.com/MahjongRepository/ronin/backend/game/internal/session"
	"github.com/MahjongRepository/ronin/backend/internal/logfile"
)

const (
	defaultCapacity  = 100
	defaultVersion   = "dev"
	shortCommitChars = 7
	environmentLocal = "local"
	environmentProd  = "prod"
	localSocketRate  = 1000
	localSocketBurst = 2000
)

type config struct {
	capacity       int
	logDir         string
	corsOrigins    []string
	replayDir      string
	databasePath   string
	internalSecret string
	logLevel       slog.Level
	logJSON        bool
	socket         server.SocketConfig
	discardHold    func() time.Duration
	version        string
	commit         string
	botBinary      string
	saveGames      bool
}

var errMissing = errors.New("required")

func loadConfig(getenv func(string) string) (config, error) {
	cfg := config{
		logDir:         getenv("GAME_LOG_DIR"),
		replayDir:      getenv("GAME_REPLAY_DIR"),
		databasePath:   getenv("AUTH_DATABASE_PATH"),
		internalSecret: getenv("AUTH_INTERNAL_API_SECRET"),
		version:        cmp.Or(getenv("APP_VERSION"), defaultVersion),
		commit:         cmp.Or(getenv("GIT_COMMIT"), buildCommit()),
		botBinary:      getenv("GAME_BOT_BINARY"),
	}
	for _, name := range [...]string{
		"GAME_REPLAY_DIR", "AUTH_DATABASE_PATH", "AUTH_INTERNAL_API_SECRET",
	} {
		if getenv(name) == "" {
			return config{}, fmt.Errorf("%s: %w", name, errMissing)
		}
	}

	var err error
	cfg.capacity, err = capacityOf(getenv("GAME_MAX_CAPACITY"))
	if err != nil {
		return config{}, fmt.Errorf("GAME_MAX_CAPACITY: %w", err)
	}

	cfg.corsOrigins, err = stringListOf(getenv("GAME_CORS_ORIGINS"))
	if err != nil {
		return config{}, fmt.Errorf("GAME_CORS_ORIGINS: %w", err)
	}

	cfg.logLevel, err = logfile.ParseLevel(getenv("LOG_LEVEL"))
	if err != nil {
		return config{}, fmt.Errorf("LOG_LEVEL: %w", err)
	}

	cfg.logJSON, err = logfile.IsJSONFormat(getenv("LOG_FORMAT"))
	if err != nil {
		return config{}, fmt.Errorf("LOG_FORMAT: %w", err)
	}

	cfg.saveGames, err = isSwitchedOn(getenv("GAME_SAVE_RUNNING_GAMES"))
	if err != nil {
		return config{}, fmt.Errorf("GAME_SAVE_RUNNING_GAMES: %w", err)
	}

	local, err := isLocalEnvironment(getenv("GAME_ENVIRONMENT"))
	if err != nil {
		return config{}, fmt.Errorf("GAME_ENVIRONMENT: %w", err)
	}

	cfg.socket, cfg.discardHold = server.DefaultSocketConfig(), session.RandomDiscardHold
	if local {
		cfg.socket.Rate, cfg.socket.Burst = localSocketRate, localSocketBurst
		cfg.discardHold = nil
	}

	return cfg, nil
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

var errCapacity = errors.New("must be an integer of 1 or more")

func capacityOf(value string) (int, error) {
	if value == "" {
		return defaultCapacity, nil
	}

	n, err := strconv.Atoi(strings.TrimSpace(value))
	if err != nil || n < 1 {
		return 0, errCapacity
	}

	return n, nil
}

var errStringList = errors.New("must be a non-empty JSON array of strings or comma-separated list")

func stringListOf(value string) ([]string, error) {
	trimmed := strings.TrimSpace(value)
	if strings.HasPrefix(trimmed, "[") {
		var list []string
		err := json.Unmarshal([]byte(trimmed), &list)
		if err != nil || len(list) == 0 {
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

	if len(list) == 0 {
		return nil, errStringList
	}

	return list, nil
}

var errEnvironment = errors.New("must be 'local', 'prod', or unset")

func isLocalEnvironment(value string) (bool, error) {
	switch strings.ToLower(strings.TrimSpace(value)) {
	case environmentProd, "":
		return false, nil
	case environmentLocal:
		return true, nil
	}

	return false, errEnvironment
}

var errSwitch = errors.New("must be 'on', 'off', or unset")

func isSwitchedOn(value string) (bool, error) {
	switch strings.ToLower(strings.TrimSpace(value)) {
	case "off", "":
		return false, nil
	case "on":
		return true, nil
	}

	return false, errSwitch
}
