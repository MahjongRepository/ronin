package bots

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"syscall"
	"testing"
	"time"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
)

const (
	fakeWorkerName = "fake-bot-worker"
	receivedFile   = "received.jsonl"

	forgetOnce = "forget"
	crashOnce  = "crash"
	hangOnce   = "hang"
	chatOnce   = "chat"
	gate       = "gate"
)

func TestMain(m *testing.M) {
	if filepath.Base(os.Args[0]) == fakeWorkerName {
		err := runFakeWorker(filepath.Dir(os.Args[0]))
		if err != nil {
			fmt.Fprintln(os.Stderr, err)
			os.Exit(1)
		}

		return
	}

	os.Exit(m.Run())
}

func TestHostStart_WhenTheBinaryIsABareName_ShouldFindItThroughPATH(t *testing.T) {
	t.Setenv("PATH", linkFakeWorker(t))

	host, err := Start(t.Context(), fakeWorkerName, slog.New(slog.DiscardHandler))
	if err != nil {
		t.Fatalf("Start of a bare name = %v, want the binary on PATH started", err)
	}

	host.Close()
}

func TestHostDecide_WhenTheWorkerForgetsOrCrashes_ShouldSendTheWholeHandAndOtherwiseOnlyNewEvents(t *testing.T) {
	fake := startFake(t)
	fake.mustDecide(t, asking(0, 0, 3))
	fake.mustDecide(t, asking(0, 0, 5))

	fake.mark(t, forgetOnce)
	fake.mustDecide(t, asking(0, 0, 7))

	fake.mustCrash(t, asking(0, 0, 8))
	fake.mustDecide(t, asking(0, 0, 9))
	fake.mustDecide(t, asking(0, 1, 2))
	fake.wantReceived(
		t, "hello", "seat 0: 0+3", "seat 0: 3+2", "seat 0: 5+2", "seat 0: 0+7", "seat 0: 7+1", "hello", "seat 0: 0+9",
		"seat 0: 0+2",
	)
	if logged := fake.logs.String(); !strings.Contains(logged, "bot worker lost") || !strings.Contains(logged, "exit status 1") {
		t.Errorf("log after the crash = %s, want the lost worker's exit status", logged)
	}
}

func TestHostDecide_WhenTheWorkerCrashesTwiceInARow_ShouldHoldTheRestartBackUntilTheDelayEndsAndForgetItAfterAnAnswer(t *testing.T) {
	fake := startFake(t)
	fake.mustCrash(t, asking(0, 0, 1))
	fake.mustCrash(t, asking(0, 0, 2))
	_, err := fake.host.Decide(t.Context(), asking(0, 0, 3))
	if !errors.Is(err, errBackingOff) {
		t.Errorf("Decide right after the second crash = %v, want %v", err, errBackingOff)
	}

	fake.host.retryAt = time.Now()
	fake.mustDecide(t, asking(0, 0, 4))
	fake.mustCrash(t, asking(0, 0, 5))
	fake.mustDecide(t, asking(0, 0, 6))
	fake.wantReceived(
		t, "hello", "seat 0: 0+1", "hello", "seat 0: 0+2", "hello", "seat 0: 0+4", "seat 0: 4+1", "hello", "seat 0: 0+6",
	)
}

func TestHostDecide_WhenTheWorkerIsSilent_ShouldFailAndAskANewProcessNext(t *testing.T) {
	fake := startFake(t)
	fake.mark(t, hangOnce)
	fake.host.watchdog = 500 * time.Millisecond
	_, err := fake.host.Decide(t.Context(), asking(0, 0, 3))
	if !errors.Is(err, os.ErrDeadlineExceeded) {
		t.Errorf("Decide of a silent worker = %v, want the watchdog's deadline", err)
	}

	fake.host.watchdog = defaultWatchdog
	fake.mustDecide(t, asking(0, 0, 3))
	fake.wantReceived(t, "hello", "seat 0: 0+3", "hello", "seat 0: 0+3")
}

func TestHostDecide_WhenTheLogLevelHidesDiagnostics_ShouldStillDrainTheWorkersStderr(t *testing.T) {
	fake := startFakeLogging(t, slog.LevelError)
	fake.mark(t, chatOnce)
	fake.mustDecide(t, asking(0, 0, 3))
	fake.mustDecide(t, asking(0, 0, 4))
	fake.wantReceived(t, "hello", "seat 0: 0+3", "seat 0: 3+1")
}

func TestHostDecide_WhenARequestIsCancelledAfterItWasWritten_ShouldKeepItsReplyFromTheNextSeat(t *testing.T) {
	fake := startFake(t)
	openGate := fake.shutGate(t)
	ctx, cancel := context.WithCancel(t.Context())
	first := fake.decideAside(ctx, asking(1, 0, 3))
	letThrough := openGate()
	second := fake.decideAside(t.Context(), asking(2, 0, 4))
	fake.awaitQueued(1)

	cancel()
	if got := <-first; !errors.Is(got.err, context.Canceled) {
		t.Errorf("cancelled Decide = %+v, want it cancelled while the worker still thinks", got)
	}

	letThrough()
	if got := <-second; got.err != nil || got.index != 2 {
		t.Errorf("Decide of seat 2 = %+v, want its own answer 2", got)
	}

	fake.mustDecide(t, asking(1, 0, 6))
	fake.wantReceived(t, "hello", "seat 1: 0+3", "seat 2: 0+4", "seat 1: 3+3")
}

func TestHostRelease_WhenDecidesAreQueued_ShouldReachTheWorkerAfterThem(t *testing.T) {
	fake := startFake(t)
	openGate := fake.shutGate(t)
	first := fake.decideAside(t.Context(), asking(1, 0, 3))
	letThrough := openGate()
	second := fake.decideAside(t.Context(), asking(2, 0, 4))
	fake.awaitQueued(1)
	fake.host.Release("g1")

	letThrough()
	for _, answered := range []<-chan answer{first, second} {
		if got := <-answered; got.err != nil {
			t.Errorf("Decide queued before the release: %v", got.err)
		}
	}

	fake.mustDecide(t, asking(1, 0, 6))
	fake.wantReceived(t, "hello", "seat 1: 0+3", "seat 2: 0+4", "release g1", "seat 1: 0+6")
}

type fakeHost struct {
	host *Host
	dir  string
	logs *bytes.Buffer
}

func startFake(t *testing.T) fakeHost {
	t.Helper()
	return startFakeLogging(t, slog.LevelInfo)
}

func linkFakeWorker(t *testing.T) (dir string) {
	t.Helper()
	self, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}

	dir = t.TempDir()
	err = os.Symlink(self, filepath.Join(dir, fakeWorkerName))
	if err != nil {
		t.Fatal(err)
	}

	return dir
}

func startFakeLogging(t *testing.T, level slog.Level) fakeHost {
	t.Helper()
	dir := linkFakeWorker(t)
	logs := &bytes.Buffer{}
	logger := slog.New(slog.NewTextHandler(io.MultiWriter(t.Output(), logs), &slog.HandlerOptions{Level: level}))
	host, err := Start(t.Context(), filepath.Join(dir, fakeWorkerName), logger)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(host.Close)

	return fakeHost{host: host, dir: dir, logs: logs}
}

func (f fakeHost) mustDecide(t *testing.T, question Question) {
	t.Helper()
	index, err := f.host.Decide(t.Context(), question)
	if err != nil || index != question.Seat.Index() {
		t.Fatalf("Decide = %d, %v, want the fake's answer %d", index, err, question.Seat.Index())
	}
}

func (f fakeHost) mustCrash(t *testing.T, question Question) {
	t.Helper()
	f.mark(t, crashOnce)
	_, err := f.host.Decide(t.Context(), question)
	if !errors.Is(err, errWorkerHungUp) {
		t.Fatalf("Decide of a crashing worker = %v, want %v", err, errWorkerHungUp)
	}
}

func (f fakeHost) decideAside(ctx context.Context, question Question) <-chan answer {
	answered := make(chan answer, 1)
	go func() {
		index, err := f.host.Decide(ctx, question)
		answered <- answer{index: index, err: err}
	}()

	return answered
}

func (f fakeHost) awaitQueued(jobs int) {
	for {
		f.host.mu.Lock()
		queued := len(f.host.queue)
		f.host.mu.Unlock()
		if queued == jobs {
			return
		}

		runtime.Gosched()
	}
}

func (f fakeHost) mark(t *testing.T, name string) {
	t.Helper()
	err := os.WriteFile(filepath.Join(f.dir, name), nil, 0o600)
	if err != nil {
		t.Fatal(err)
	}
}

func (f fakeHost) shutGate(t *testing.T) (awaitWorker func() (letThrough func())) {
	t.Helper()
	path := filepath.Join(f.dir, gate)
	err := syscall.Mkfifo(path, 0o600)
	if err != nil {
		t.Fatal(err)
	}

	return func() func() {
		held, err := os.OpenFile(path, os.O_WRONLY, 0)
		if err != nil {
			t.Fatal(err)
		}

		err = os.Remove(path)
		if err != nil {
			t.Fatal(err)
		}

		return func() { _ = held.Close() }
	}
}

func (f fakeHost) wantReceived(t *testing.T, want ...string) {
	t.Helper()
	received, err := os.ReadFile(filepath.Join(f.dir, receivedFile))
	if err != nil {
		t.Fatal(err)
	}

	var got []string
	for line := range bytes.Lines(received) {
		var request fakeRequest
		err = json.Unmarshal(line, &request)
		if err != nil {
			t.Fatal(err)
		}

		switch request.Type {
		case "decide":
			got = append(got, fmt.Sprintf("seat %d: %d+%d", request.Seat, request.From, len(request.Events)))
		case "release":
			got = append(got, "release "+request.Game)
		default:
			got = append(got, request.Type)
		}
	}

	if !slices.Equal(got, want) {
		t.Errorf("the worker received\n%q, want\n%q", got, want)
	}
}

func asking(seat int, round uint32, events int) Question {
	at, _ := tile.NewSeat(seat)
	hand := make([]wireEvent, events)
	for i := range hand {
		hand[i] = drewNotice{Type: "drew_notice", Seat: i % tile.MaxSeats}
	}

	legal := []play.Action{play.RonAction(), play.TsumoAction(), play.KyuushuAction(), play.PassAction()}
	return Question{
		Game:     "g1",
		Seat:     at,
		Level:    Easy,
		Decision: play.Decision{Seat: at, Context: play.TurnAfterCall{}, Legal: legal, Default: play.PassAction()},
		round:    round,
		hand:     hand,
	}
}

type fakeRequest struct {
	Type   string
	Game   string
	Seat   int
	Round  uint32
	From   int
	Events []json.RawMessage
}

func runFakeWorker(dir string) error {
	if environment := os.Environ(); len(environment) > 0 {
		return fmt.Errorf("the worker was given an environment of %d variables", len(environment))
	}

	received, err := os.OpenFile(filepath.Join(dir, receivedFile), os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o600)
	if err != nil {
		return err
	}

	observed := map[string]int{}
	requests := bufio.NewReader(os.Stdin)
	for {
		line, err := requests.ReadBytes('\n')
		if errors.Is(err, io.EOF) {
			return received.Close()
		}

		if err != nil {
			return err
		}

		_, err = received.Write(line)
		if err != nil {
			return err
		}

		var request fakeRequest
		err = json.Unmarshal(line, &request)
		if err != nil {
			return err
		}

		reply := `{}`
		switch request.Type {
		case "hello":
			reply = `{"protocol":1,"levels":["easy","medium"]}`
		case "release":
			clear(observed)
		case "decide":
			reply = fakeDecide(dir, request, observed)
		}

		_, err = os.Stdout.WriteString(reply + "\n")
		if err != nil {
			return err
		}
	}
}

func fakeDecide(dir string, request fakeRequest, observed map[string]int) string {
	isMarked := func(name string) bool { return os.Remove(filepath.Join(dir, name)) == nil }
	if isMarked(crashOnce) {
		os.Exit(1)
	}

	if isMarked(hangOnce) {
		_, _ = io.Copy(io.Discard, os.Stdin)
	}

	if isMarked(chatOnce) {
		_, _ = os.Stderr.Write(make([]byte, 1<<20))
	}

	if isMarked(forgetOnce) {
		clear(observed)
	}

	if held, err := os.Open(filepath.Join(dir, gate)); err == nil {
		_, _ = io.Copy(io.Discard, held)
	}

	at := fmt.Sprint(request.Seat, "/", request.Round)
	if request.From > 0 && observed[at] != request.From {
		return `{"resync":true}`
	}

	observed[at] = request.From + len(request.Events)
	return fmt.Sprintf(`{"index":%d}`, request.Seat)
}
