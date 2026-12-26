#!/bin/bash

# This function runs a command silently. If it fails, it prints
# the error output and exits the script immediately.
# Arguments:
#   $1: A human-readable description of the check.
#   $2: The command to execute.
run_check() {
    local description="$1"
    local command="$2"
    output=$(eval "$command" 2>&1)
    exit_code=$?

    if [ $exit_code -ne 0 ]; then
        echo "❌ CHECK FAILED: $description"
        echo "$output"
        exit 1
    fi
}


# --- Main Execution ---

echo "❯ Running all checks..."

run_check "Go format" "make format-go"
run_check "Go lint" "make lint-go"
run_check "Go test" "make test-go"
run_check "i18n" "make check-i18n"
run_check "Fixtures" "make fixtures-check"
run_check "Worktrees" "make test-worktrees"

# --- Frontend Checks ---
run_check "Frontend format" "make format-frontend"
run_check "Frontend lint" "make lint-frontend"
run_check "Frontend typecheck" "make typecheck-frontend"
run_check "Frontend test" "make test-frontend"

# If the script reaches this line, it's because no check failed and the script never exited.
echo "🎉 All checks are good, thank you!"
