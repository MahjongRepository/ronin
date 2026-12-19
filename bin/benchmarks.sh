#!/bin/bash

declare -A BENCHMARKS=(
    [engine]="./game/internal/replay BenchmarkRun_FullGame 1s"
    [router]="./game/internal/server BenchmarkRouter_FullGame 1s"
    [socket]="./game/internal/server BenchmarkSocket_FullGame 1s"
    [pages]="./lobby/internal/app BenchmarkHandler_Pages 300ms"
    [rooms]="./lobby/internal/app BenchmarkSocket_RoomToGameStart 1s"
)
GAME_BENCHMARKS=(engine router socket)
LOBBY_BENCHMARKS=(pages rooms)

select_benchmarks() {
    case "$1" in
        "") SELECTED_BENCHMARKS=("${GAME_BENCHMARKS[@]}" "${LOBBY_BENCHMARKS[@]}") ;;
        game) SELECTED_BENCHMARKS=("${GAME_BENCHMARKS[@]}") ;;
        lobby) SELECTED_BENCHMARKS=("${LOBBY_BENCHMARKS[@]}") ;;
        *)
            if [[ ! -v BENCHMARKS[$1] ]]; then
                echo "unknown benchmark BENCH=$1, expected game, lobby or one of: ${GAME_BENCHMARKS[*]} ${LOBBY_BENCHMARKS[*]}"
                return 1
            fi
            SELECTED_BENCHMARKS=("$1")
            ;;
    esac
}

shipped_pgo_flag() {
    local root="$1"
    local package="$2"
    local server="${package#./}"
    local pgo_files=("$root/backend/${server%%/*}"/cmd/*/default.pgo)
    if [[ -f ${pgo_files[0]} ]]; then
        echo "-pgo=${pgo_files[0]}"
    else
        echo "-pgo=off"
    fi
}
