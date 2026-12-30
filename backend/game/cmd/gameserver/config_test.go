package main

import (
	"errors"
	"maps"
	"testing"

	"github.com/google/go-cmp/cmp"

	"github.com/MahjongRepository/ronin/backend/game/internal/server"
)

func env(overrides map[string]string) func(string) string {
	values := map[string]string{
		"GAME_REPLAY_DIR":          "/data/replays",
		"GAME_CORS_ORIGINS":        "http://localhost:8710",
		"AUTH_DATABASE_PATH":       "/data/game.db",
		"AUTH_INTERNAL_API_SECRET": "internal-secret",
		"APP_VERSION":              "",
		"GIT_COMMIT":               "abc1234",
	}
	maps.Copy(values, overrides)
	return func(name string) string { return values[name] }
}

func TestLoadConfig_WhenEnvironmentIsLocal_ShouldLoosenOnlyTheMessageBudgetAndHoldNoDiscard(t *testing.T) {
	prod := server.DefaultSocketConfig()
	for _, value := range []string{"", "prod"} {
		cfg, err := loadConfig(env(map[string]string{"GAME_ENVIRONMENT": value}))
		if err != nil {
			t.Fatalf("loadConfig(GAME_ENVIRONMENT=%q) error = %v", value, err)
		}
		if !cmp.Equal(cfg.socket, prod) {
			t.Errorf("GAME_ENVIRONMENT=%q socket = %+v, want production's %+v", value, cfg.socket, prod)
		}
		if cfg.discardHold == nil {
			t.Errorf("GAME_ENVIRONMENT=%q holds no discard, want production's hold", value)
		}
	}

	cfg, err := loadConfig(env(map[string]string{"GAME_ENVIRONMENT": " Local "}))
	if err != nil {
		t.Fatalf("loadConfig(GAME_ENVIRONMENT=local) error = %v", err)
	}
	if cfg.discardHold != nil {
		t.Error("the local environment holds discards, want none")
	}

	local := cfg.socket
	if local.Rate <= prod.Rate || local.Burst <= prod.Burst {
		t.Errorf("local rate, burst = %v, %d, want above production's %v, %d",
			local.Rate, local.Burst, prod.Rate, prod.Burst)
	}

	local.Rate, local.Burst = prod.Rate, prod.Burst
	if !cmp.Equal(local, prod) {
		t.Errorf("local socket beyond its message budget = %+v, want production's %+v", local, prod)
	}
}

func TestLoadConfig_WhenAVariableIsMissingOrInvalid_ShouldRefuseNamingIt(t *testing.T) {
	tests := []struct {
		name     string
		variable string
		value    string
		want     error
	}{
		{"no internal secret", "AUTH_INTERNAL_API_SECRET", "", errMissing},
		{"unknown environment", "GAME_ENVIRONMENT", "staging", errEnvironment},
		{"unclear switch", "GAME_SAVE_RUNNING_GAMES", "yes", errSwitch},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			_, err := loadConfig(env(map[string]string{tc.variable: tc.value}))
			if !errors.Is(err, tc.want) {
				t.Errorf("loadConfig(%s=%q) error = %v, want %v", tc.variable, tc.value, err, tc.want)
			}
		})
	}
}
