export AUTH_DATABASE_PATH="${AUTH_DATABASE_PATH:-var/storage.db}"
export LOBBY_ALLOWED_HOSTS="${LOBBY_ALLOWED_HOSTS:-localhost,127.0.0.1,*.local}"
export LOBBY_REPLAY_DIR="${LOBBY_REPLAY_DIR:-var/replays}"
export LOBBY_METRICS_DB_PATH="${LOBBY_METRICS_DB_PATH:-var/metrics/metrics.db}"
export LOBBY_WS_ALLOWED_ORIGIN="${LOBBY_WS_ALLOWED_ORIGIN:-http://localhost:$LOBBY_PORT}"
export LOBBY_GAME_SERVER_URL="${LOBBY_GAME_SERVER_URL:-http://localhost:$GAME_PORT}"
export LOBBY_GAME_SERVER_WS_URL="${LOBBY_GAME_SERVER_WS_URL:-ws://localhost:$GAME_PORT}"
export GAME_REPLAY_DIR="${GAME_REPLAY_DIR:-var/replays}"
export GAME_SAVE_RUNNING_GAMES="${GAME_SAVE_RUNNING_GAMES:-on}"
export GAME_CORS_ORIGINS="http://localhost:$LOBBY_PORT"
export COMMAND_LOG_FILE="${COMMAND_LOG_FILE:-var/logs/commands.log}"

drop_saved_games() {
    local live="${AUTH_DATABASE_PATH%.db}-live.db"
    rm -f "$live" "$live-wal" "$live-shm"
}
