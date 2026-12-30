#!/bin/sh
set -eu

if [ $# -lt 1 ] || [ $# -gt 2 ] || [ -z "$1" ]; then
    echo "usage: $0 <new branch> [path]" >&2
    exit 2
fi

branch=$1
checkout=$(cd "$(dirname "$0")/.." && pwd)
main=$(dirname "$(git -C "$checkout" rev-parse --path-format=absolute --git-common-dir)")
path=${2:-$(dirname "$main")/.worktrees/$(basename "$main")/$(echo "$branch" | tr / -)}
case "$path" in
    /*) ;;
    *) path=$PWD/$path ;;
esac

git -C "$checkout" worktree add -b "$branch" "$path" >&2
make -C "$path" setup-worktree >&2 || {
    echo "the worktree is at $path, but its setup failed: fix the cause and run make setup-worktree there" >&2
    exit 1
}
echo "$path"
