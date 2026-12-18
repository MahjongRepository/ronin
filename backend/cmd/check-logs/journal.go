package main

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"
)

var (
	errorPattern = regexp.MustCompile(
		`"level":\s*"(?i:error|critical)"|ERROR:|CRITICAL:|Traceback |\w+Error:|\w+Exception:|^panic: |^fatal error: `)
	gameIDPattern = regexp.MustCompile(
		`game_id['"]?\s*[:=]\s*['"]?([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})`)
	unixSecondsPattern = regexp.MustCompile(`(?m)^\s*UNIX seconds:\s*@(\d+)(?:\.(\d+))?\s*$`)
	journalSelectors   = [][]string{{"--namespace=ronin"}, {"CONTAINER_TAG=ronin"}}
)

type cutoff struct {
	journalSince string
	utcISO       string
}

type logError struct {
	at        time.Time
	container string
	message   string
	gameID    string
}

func parseCutoff(systemdAnalyzeOutput string) (cutoff, error) {
	match := unixSecondsPattern.FindStringSubmatch(systemdAnalyzeOutput)
	if match == nil {
		return cutoff{}, fmt.Errorf("no UNIX seconds line in systemd-analyze output: %q", systemdAnalyzeOutput)
	}

	seconds, err := strconv.ParseInt(match[1], 10, 64)
	if err != nil {
		return cutoff{}, fmt.Errorf("parse UNIX seconds %q: %w", match[1], err)
	}

	microseconds, err := strconv.ParseInt((match[2] + "000000")[:6], 10, 64)
	if err != nil {
		return cutoff{}, fmt.Errorf("parse UNIX seconds fraction %q: %w", match[2], err)
	}

	journalSince := "@" + match[1]
	if match[2] != "" {
		journalSince += "." + match[2]
	}

	instant := time.Unix(seconds, microseconds*int64(time.Microsecond)).UTC()
	return cutoff{journalSince: journalSince, utcISO: isoformat(instant)}, nil
}

func isoformat(t time.Time) string {
	if t.Nanosecond() == 0 {
		return t.Format("2006-01-02T15:04:05-07:00")
	}

	return t.Format("2006-01-02T15:04:05.000000-07:00")
}

func resolveCutoff(ctx context.Context, since string) (cutoff, error) {
	command := exec.CommandContext(ctx, "/usr/bin/systemd-analyze", "timestamp", "--", since)
	command.Env = append(os.Environ(), "LC_ALL=C")
	var stderr bytes.Buffer
	command.Stderr = &stderr
	output, err := command.Output()
	if err != nil {
		return cutoff{}, fmt.Errorf("systemd-analyze timestamp %q: %w: %s", since, err, strings.TrimSpace(stderr.String()))
	}

	return parseCutoff(string(output))
}

func findGameID(message string) string {
	if strings.HasPrefix(message, "{") {
		var payload map[string]any
		if json.Unmarshal([]byte(message), &payload) == nil {
			gameID, ok := payload["game_id"].(string)
			if ok {
				return gameID
			}
		}
	}

	match := gameIDPattern.FindStringSubmatch(message)
	if match == nil {
		return ""
	}

	return match[1]
}

func readLogErrors(ctx context.Context, since cutoff) ([]logError, error) {
	var errs []logError
	for _, selector := range journalSelectors {
		selected, err := readJournalErrors(ctx, selector, since)
		if err != nil {
			return nil, err
		}

		errs = append(errs, selected...)
	}

	slices.SortStableFunc(errs, func(a, b logError) int { return a.at.Compare(b.at) })
	return errs, nil
}

func readJournalErrors(ctx context.Context, selector []string, since cutoff) ([]logError, error) {
	args := slices.Concat(selector, []string{"--since", since.journalSince, "--no-pager", "--all", "-o", "json"})
	command := exec.CommandContext(ctx, "/usr/bin/journalctl", args...)
	var stderr bytes.Buffer
	command.Stderr = &stderr
	stdout, err := command.StdoutPipe()
	if err != nil {
		return nil, err
	}

	err = command.Start()
	if err != nil {
		return nil, fmt.Errorf("start journalctl %s: %w", strings.Join(selector, " "), err)
	}

	var errs []logError
	reader := bufio.NewReader(stdout)
	var readErr error
	for readErr == nil {
		var line string
		line, readErr = reader.ReadString('\n')
		parsed, ok := parseJournalLine(line)
		if ok {
			errs = append(errs, parsed)
		}
	}

	waitErr := command.Wait()
	if waitErr != nil {
		return nil, fmt.Errorf("journalctl %s: %w: %s", strings.Join(selector, " "), waitErr,
			strings.TrimSpace(stderr.String()))
	}

	if !errors.Is(readErr, io.EOF) {
		return nil, fmt.Errorf("read journalctl %s: %w", strings.Join(selector, " "), readErr)
	}

	return errs, nil
}

func parseJournalLine(line string) (logError, bool) {
	var entry struct {
		Message          json.RawMessage `json:"MESSAGE"`
		RealtimeMicros   string          `json:"__REALTIME_TIMESTAMP"`
		ContainerName    string          `json:"CONTAINER_NAME"`
		SyslogIdentifier string          `json:"SYSLOG_IDENTIFIER"`
	}
	if json.Unmarshal([]byte(line), &entry) != nil {
		return logError{}, false
	}

	var message string
	if json.Unmarshal(entry.Message, &message) != nil || !errorPattern.MatchString(message) {
		return logError{}, false
	}

	micros, err := strconv.ParseInt(entry.RealtimeMicros, 10, 64)
	if err != nil {
		return logError{}, false
	}

	container := entry.ContainerName
	if container == "" {
		container = entry.SyslogIdentifier
	}

	return logError{
		at:        time.UnixMicro(micros).UTC(),
		container: container,
		message:   message,
		gameID:    findGameID(message),
	}, true
}
