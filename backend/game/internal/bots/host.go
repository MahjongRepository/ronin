package bots

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"maps"
	"os"
	"os/exec"
	"runtime/debug"
	"slices"
	"sync"
	"time"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
)

const (
	defaultWatchdog = 2 * time.Second
	firstBackoff    = time.Second
	longestBackoff  = 30 * time.Second

	binaryHashDigits = 12
)

var (
	errClosed       = errors.New("the bot host is closed")
	errBackingOff   = errors.New("the bot worker keeps failing and is not restarted yet")
	errWorkerExited = errors.New("the bot worker exited")
	errWorkerHungUp = errors.New("the bot worker hung up")
	errResyncTwice  = errors.New("the bot worker asked twice for the whole hand")
)

type Host struct {
	path     string
	log      *slog.Logger
	watchdog time.Duration
	levels   []Level
	hash     string

	ctx    context.Context
	cancel context.CancelFunc
	done   chan struct{}

	mu     sync.Mutex
	queue  []func()
	queued chan struct{}

	worker       *worker
	acknowledged map[gameSeat]progress
	failures     int
	retryAt      time.Time
}

type gameSeat struct {
	game string
	seat tile.Seat
}

type progress struct {
	round  uint32
	events int
}

type answer struct {
	index int
	err   error
}

func Start(ctx context.Context, path string, log *slog.Logger) (*Host, error) {
	resolved, err := exec.LookPath(path)
	if err != nil {
		return nil, err
	}

	hash, err := hashBinary(resolved)
	if err != nil {
		return nil, err
	}

	ctx, cancel := context.WithCancel(ctx)
	h := &Host{
		path:         resolved,
		log:          log,
		hash:         hash,
		watchdog:     defaultWatchdog,
		ctx:          ctx,
		cancel:       cancel,
		done:         make(chan struct{}),
		queued:       make(chan struct{}, 1),
		acknowledged: map[gameSeat]progress{},
	}

	levels, err := h.spawnWorker()
	if err != nil {
		cancel()
		return nil, err
	}

	h.levels = levels
	h.log.Info("bot binary hashed", "hash", hash)
	go h.run()
	return h, nil
}

func hashBinary(path string) (string, error) {
	binary, err := os.Open(path)
	if err != nil {
		return "", err
	}
	defer func() { _ = binary.Close() }()

	digest := sha256.New()
	_, err = io.Copy(digest, binary)
	if err != nil {
		return "", fmt.Errorf("hash the bot binary: %w", err)
	}

	return hex.EncodeToString(digest.Sum(nil))[:binaryHashDigits], nil
}

func (h *Host) Levels() []Level {
	return slices.Clone(h.levels)
}

func (h *Host) BinaryHash() string {
	return h.hash
}

func (h *Host) Decide(ctx context.Context, question Question) (int, error) {
	answered := make(chan answer, 1)
	h.enqueue(func() {
		index, err := h.decide(ctx, question)
		answered <- answer{index: index, err: err}
	})

	select {
	case a := <-answered:
		return a.index, a.err
	case <-ctx.Done():
		return 0, ctx.Err()
	case <-h.done:
		return 0, errClosed
	}
}

func (h *Host) Release(game string) {
	h.enqueue(func() { h.release(game) })
}

func (h *Host) Close() {
	h.cancel()
	<-h.done
}

func (h *Host) enqueue(job func()) {
	h.mu.Lock()
	h.queue = append(h.queue, job)
	h.mu.Unlock()

	select {
	case h.queued <- struct{}{}:
	default:
	}
}

func (h *Host) takeQueue() []func() {
	h.mu.Lock()
	defer h.mu.Unlock()
	jobs := h.queue
	h.queue = nil
	return jobs
}

func (h *Host) run() {
	defer close(h.done)
	defer h.stopWorker()
	defer func() {
		if r := recover(); r != nil {
			h.log.Error("bot host panicked", "error", r, "stack", string(debug.Stack()))
		}
	}()

	for {
		select {
		case <-h.ctx.Done():
			return
		case <-h.queued:
		}

		for _, job := range h.takeQueue() {
			if h.ctx.Err() != nil {
				return
			}

			job()
		}
	}
}

func (h *Host) decide(ctx context.Context, question Question) (int, error) {
	err := ctx.Err()
	if err != nil {
		return 0, err
	}

	err = h.ensureWorker()
	if err != nil {
		return 0, err
	}

	at := gameSeat{game: question.Game, seat: question.Seat}
	from := 0
	if seen := h.acknowledged[at]; seen.round == question.round {
		from = seen.events
	}

	delete(h.acknowledged, at)
	reply, err := h.ask(question, from)
	if err == nil && reply.Resync {
		reply, err = h.ask(question, 0)
	}

	switch {
	case err != nil:
		return 0, err
	case reply.Resync:
		return 0, errResyncTwice
	case reply.Error != nil:
		return 0, fmt.Errorf("the bot worker refused: %s", *reply.Error)
	}

	h.acknowledged[at] = progress{round: question.round, events: len(question.hand)}
	h.failures, h.retryAt = 0, time.Time{}
	return *reply.Index, nil
}

func (h *Host) ask(question Question, from int) (decideReply, error) {
	var reply decideReply
	err := h.worker.exchange(question.request(from), &reply, h.watchdog)
	if err == nil {
		err = reply.check(len(question.Decision.Legal))
	}

	if err != nil {
		h.loseWorker(err)
		return decideReply{}, err
	}

	return reply, nil
}

func (r decideReply) check(legal int) error {
	variants := 0
	for _, present := range [...]bool{r.Index != nil, r.Resync, r.Error != nil} {
		if present {
			variants++
		}
	}

	if variants != 1 {
		return fmt.Errorf("the bot worker's reply has %d variants, want 1", variants)
	}

	if r.Index != nil && (*r.Index < 0 || *r.Index >= legal) {
		return fmt.Errorf("the bot worker chose %d of %d legal actions", *r.Index, legal)
	}

	return nil
}

func (h *Host) release(game string) {
	maps.DeleteFunc(h.acknowledged, func(at gameSeat, _ progress) bool { return at.game == game })
	if h.worker == nil || h.worker.hasExited() {
		return
	}

	err := h.worker.exchange(releaseRequest{Type: "release", Game: game}, &releaseReply{}, h.watchdog)
	if err != nil {
		h.loseWorker(err)
	}
}

func (h *Host) ensureWorker() error {
	if h.worker != nil && h.worker.hasExited() {
		h.loseWorker(h.worker.exitReason())
	}

	if h.worker != nil {
		return nil
	}

	if time.Now().Before(h.retryAt) {
		return errBackingOff
	}

	_, err := h.spawnWorker()
	if err != nil {
		h.countFailure()
		return err
	}

	h.log.Info("bot worker restarted")
	return nil
}

func (h *Host) spawnWorker() ([]Level, error) {
	w, err := spawn(h.ctx, h.path, h.log)
	if err != nil {
		return nil, err
	}

	levels, err := w.hello(h.watchdog)
	if err != nil {
		return nil, w.stopAfter(err)
	}

	h.worker = w
	return levels, nil
}

func (h *Host) loseWorker(reason error) {
	reason = h.worker.stopAfter(reason)
	h.worker = nil
	clear(h.acknowledged)
	h.countFailure()
	if h.ctx.Err() == nil {
		h.log.Warn("bot worker lost", "error", reason)
	}
}

func (h *Host) stopWorker() {
	if h.worker != nil {
		h.worker.stop()
		h.worker = nil
	}
}

func (h *Host) countFailure() {
	h.failures++
	if h.failures > 1 {
		h.retryAt = time.Now().Add(min(firstBackoff<<min(h.failures-2, 5), longestBackoff))
	}
}
