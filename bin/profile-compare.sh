#!/bin/bash

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
PROJECT_ROOT="$(dirname "$SCRIPT_DIR")"
. "$SCRIPT_DIR/benchmarks.sh"

if [[ $# -eq 1 && -d $1/backend/game_v2 && ! -f $1/backend/go.mod ]]; then
    echo "the baseline $1 predates the backend split (commit 9f9a68c3): pick a base at or after it"
    exit 2
fi

if [[ $# -ne 1 || ! -d $1/backend/game ]]; then
    echo "usage: $0 <baseline checkout of this repo, such as a git worktree of the base commit>"
    exit 2
fi

BASE_ROOT="$(cd "$1" && pwd)"
STAMP="$(date +%Y-%m-%d_%H-%M-%S)"
OUT="$PROJECT_ROOT/var/profiles/compare_$STAMP"
BENCH_COUNT="${BENCH_COUNT:-5}"
SIDE_ORDER=(base head head base base head)

select_benchmarks "${BENCH:-}"

describe_checkout() {
    local root="$1"
    local revision
    revision=$(git -C "$root" rev-parse --short HEAD)
    if [[ -n $(git -C "$root" status --porcelain) ]]; then
        revision="$revision with uncommitted changes"
    fi
    echo "$revision ($root)"
}

side_root() {
    if [[ $1 == base ]]; then
        echo "$BASE_ROOT"
    else
        echo "$PROJECT_ROOT"
    fi
}

run_side() {
    local name="$1"
    local side="$2"
    local package="$3"
    local benchmark="$4"
    local benchtime="$5"
    local output
    output=$(cd "$(side_root "$side")/backend/${package#./}" && "$OUT/$name.$side.test" -test.run '^$' \
        -test.bench "^$benchmark\$" -test.benchmem -test.count "$BENCH_COUNT" -test.benchtime "$benchtime")
    if ! grep -q "^$benchmark" <<< "$output"; then
        echo "the $side checkout has no $benchmark in $package"
        return 1
    fi
    echo "$output" >> "$OUT/$name.$side.txt"
}

mkdir -p "$OUT"
echo "base: $(describe_checkout "$BASE_ROOT")"
echo "head: $(describe_checkout "$PROJECT_ROOT")"
echo "order: ${SIDE_ORDER[*]}, $BENCH_COUNT runs each"
echo ""

for name in "${SELECTED_BENCHMARKS[@]}"; do
    read -r package benchmark benchtime <<< "${BENCHMARKS[$name]}"
    pgo_flag="$(shipped_pgo_flag "$PROJECT_ROOT" "$package")"
    echo "=== $name: $benchmark ($package), both sides built with $pgo_flag ==="
    for side in base head; do
        go test -C "$(side_root "$side")/backend" -c "$pgo_flag" -o "$OUT/$name.$side.test" "$package"
        if [[ ! -f $OUT/$name.$side.test ]]; then
            echo "the $side checkout has no $benchmark in $package"
            exit 1
        fi
    done
    for side in "${SIDE_ORDER[@]}"; do
        echo "  running $side..."
        run_side "$name" "$side" "$package" "$benchmark" "$benchtime"
    done
    echo ""
    (cd "$PROJECT_ROOT/backend" && go tool benchstat base="$OUT/$name.base.txt" head="$OUT/$name.head.txt")
    echo ""
done

echo "results: $OUT"
