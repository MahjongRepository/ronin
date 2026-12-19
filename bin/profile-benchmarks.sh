#!/bin/bash

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
PROJECT_ROOT="$(dirname "$SCRIPT_DIR")"
. "$SCRIPT_DIR/benchmarks.sh"

PROFILE_ROOT="$PROJECT_ROOT/var/profiles"
STAMP="$(date +%Y-%m-%d_%H-%M-%S)"
BENCH_COUNT="${BENCH_COUNT:-10}"

select_benchmarks "${BENCH:-}"

for name in "${SELECTED_BENCHMARKS[@]}"; do
    read -r package benchmark benchtime <<< "${BENCHMARKS[$name]}"
    pgo_flag="$(shipped_pgo_flag "$PROJECT_ROOT" "$package")"
    dir="$PROFILE_ROOT/${name}_$STAMP"
    mkdir -p "$dir"
    echo "=== $name: $benchmark ($package), $BENCH_COUNT runs of $benchtime, $pgo_flag ==="
    go test -C "$PROJECT_ROOT/backend" -run '^$' -bench "^$benchmark\$" -benchmem -count "$BENCH_COUNT" -benchtime "$benchtime" \
        "$pgo_flag" -cpuprofile "$dir/cpu.prof" -memprofile "$dir/allocs.prof" -o "$dir/bench.test" "$package" |
        tee "$dir/bench.txt"
    echo ""
    (cd "$PROJECT_ROOT/backend" && go tool benchstat "$name=$dir/bench.txt")
    echo ""
    bash "$SCRIPT_DIR/profile-report.sh" "$dir"
    echo ""
done
