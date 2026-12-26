#!/bin/sh

case "$0" in
    */worktree-settings.sh) PROJECT_ROOT="$(dirname "$0")/.." ;;
esac

find_worktree_slot() (
    git_dir=$(git -C "$1" rev-parse --path-format=absolute --git-dir) || exit 1
    common_dir=$(git -C "$1" rev-parse --path-format=absolute --git-common-dir) || exit 1
    if [ "$git_dir" = "$common_dir" ]; then
        echo 0
        exit
    fi

    exec 9< "$common_dir/worktrees"
    flock 9 || exit 1
    if [ ! -s "$git_dir/ronin-slot" ]; then
        slot=1
        while cat "$common_dir"/worktrees/*/ronin-slot 2>/dev/null | grep -qx "$slot"; do
            slot=$((slot + 1))
        done
        echo "$slot" > "$git_dir/ronin-slot" || exit 1
    fi
    cat "$git_dir/ronin-slot"
)

WORKTREE_SLOT=$(find_worktree_slot "${PROJECT_ROOT:-.}") || exit 1

if [ "$WORKTREE_SLOT" = 0 ]; then
    : "${LOBBY_PORT:=8710}" "${GAME_PORT:=8712}" "${VITE_PORT:=5173}" "${GAME_V2_VITE_PORT:=5175}"
    : "${VIDEO_LOBBY_PORT:=8720}" "${VIDEO_GAME_PORT:=8722}"
    : "${BAD_NET_PUBLIC_PORT:=8724}" "${BAD_NET_TRAEFIK_PORT:=8730}" "${BAD_NET_TOXIPROXY_PORT:=8740}"
    : "${GAME_PROJECT:=ronin-game}" "${AUTH_SESSION_COOKIE:=session_id}" "${AGENT_BROWSER_SESSION:=default}"
else
    base=$((8780 + 20 * WORKTREE_SLOT))
    : "${LOBBY_PORT:=$base}" "${GAME_PORT:=$((base + 2))}"
    : "${VITE_PORT:=$((base + 3))}" "${GAME_V2_VITE_PORT:=$((base + 5))}"
    : "${VIDEO_LOBBY_PORT:=$((base + 10))}" "${VIDEO_GAME_PORT:=$((base + 12))}"
    : "${BAD_NET_PUBLIC_PORT:=$((base + 14))}" "${BAD_NET_TRAEFIK_PORT:=$((base + 16))}"
    : "${BAD_NET_TOXIPROXY_PORT:=$((base + 18))}"
    : "${GAME_PROJECT:=ronin-game-w$WORKTREE_SLOT}" "${AUTH_SESSION_COOKIE:=session_id_w$WORKTREE_SLOT}"
    : "${AGENT_BROWSER_SESSION:=ronin-w$WORKTREE_SLOT}"
fi

export WORKTREE_SLOT LOBBY_PORT GAME_PORT VITE_PORT GAME_V2_VITE_PORT VIDEO_LOBBY_PORT VIDEO_GAME_PORT
export BAD_NET_PUBLIC_PORT BAD_NET_TRAEFIK_PORT BAD_NET_TOXIPROXY_PORT
export GAME_PROJECT AUTH_SESSION_COOKIE AGENT_BROWSER_SESSION

case "$0" in
    */worktree-settings.sh)
        for name in WORKTREE_SLOT LOBBY_PORT GAME_PORT VITE_PORT GAME_V2_VITE_PORT VIDEO_LOBBY_PORT VIDEO_GAME_PORT \
            BAD_NET_PUBLIC_PORT BAD_NET_TRAEFIK_PORT BAD_NET_TOXIPROXY_PORT GAME_PROJECT AUTH_SESSION_COOKIE \
            AGENT_BROWSER_SESSION; do
            eval "echo \"export $name=\$$name\""
        done
        ;;
esac
