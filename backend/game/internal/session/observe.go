package session

import (
	"context"
	"slices"
	"sort"
	"sync"
	"time"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
	"github.com/MahjongRepository/ronin/backend/game/internal/messaging"
	"github.com/MahjongRepository/ronin/backend/internal/character"
)

const DefaultObserveDelay = 5 * time.Minute

const observedRetention = time.Minute

const observedHeartbeat = 15 * time.Second

type Observation struct {
	Game        StartedGame
	AvailableIn time.Duration
	Records     []byte
	Stickers    []ObservedSticker
	Next        int
	Ended       bool
}

type ObservedSticker struct {
	Age       time.Duration
	Seat      tile.Seat
	Character character.ID
	Sticker   int
}

type observerTimeline struct {
	started  StartedGame
	returnBy play.Option[time.Time]

	mu        sync.Mutex
	frozenAt  play.Option[time.Time]
	frozenFor time.Duration
	content   []byte
	entries   []observedEntry
	stickers  map[int]ObservedSticker
	followed  int
	endedAt   play.Option[time.Time]
	changed   chan struct{}
}

type observedEntry struct {
	sinceStart time.Duration
	contentEnd int
}

type observerEntry struct {
	timeline  *observerTimeline
	expiresAt play.Option[time.Time]
}

func newObserverTimeline(started StartedGame) *observerTimeline {
	return &observerTimeline{started: started, stickers: map[int]ObservedSticker{}, changed: make(chan struct{})}
}

func (t *observerTimeline) freeze(at time.Time) {
	t.mu.Lock()
	defer t.mu.Unlock()

	t.frozenAt = play.Some(at)
	t.announceLocked()
}

func (t *observerTimeline) thaw(at time.Time) {
	t.mu.Lock()
	defer t.mu.Unlock()

	t.thawLocked(at)
	t.announceLocked()
}

func (t *observerTimeline) thawLocked(at time.Time) {
	if t.frozenAt.OK {
		t.frozenFor += at.Sub(t.frozenAt.Value)
		t.frozenAt = play.Option[time.Time]{}
	}
}

func (t *observerTimeline) playedLocked(at time.Time) time.Duration {
	if t.frozenAt.OK {
		at = t.frozenAt.Value
	}

	return at.Sub(t.started.StartedAt) - t.frozenFor
}

func (t *observerTimeline) announceLocked() {
	close(t.changed)
	t.changed = make(chan struct{})
}

func (t *observerTimeline) follow(log *messaging.ReplayLog, upTo int, stamp time.Time) {
	t.mu.Lock()
	defer t.mu.Unlock()

	if upTo <= t.followed {
		return
	}

	content, ends := log.Observed(upTo)
	sinceStart := t.playedLocked(stamp)
	for _, end := range ends[t.followed:] {
		t.entries = append(t.entries, observedEntry{sinceStart: sinceStart, contentEnd: end})
	}

	t.content = content
	t.followed = upTo
	t.announceLocked()
}

func (t *observerTimeline) annotate(sticker ObservedSticker, stamp time.Time) {
	t.mu.Lock()
	defer t.mu.Unlock()

	t.stickers[len(t.entries)] = sticker
	t.entries = append(t.entries, observedEntry{
		sinceStart: t.playedLocked(stamp), contentEnd: len(t.content),
	})
	t.announceLocked()
}

func (t *observerTimeline) contentEndLocked(entries int) int {
	if entries == 0 {
		return 0
	}

	return t.entries[entries-1].contentEnd
}

func (t *observerTimeline) seal(endedAt time.Time) {
	t.mu.Lock()
	defer t.mu.Unlock()

	t.thawLocked(endedAt)
	t.endedAt = play.Some(endedAt)
	t.announceLocked()
}

func (t *observerTimeline) shownLocked(now time.Time) int {
	shownSinceStart := t.playedLocked(now) - t.started.ObserveDelay
	return sort.Search(len(t.entries), func(i int) bool { return t.entries[i].sinceStart > shownSinceStart })
}

func (t *observerTimeline) firstEntryInLocked(now time.Time) time.Duration {
	switch {
	case len(t.entries) > 0:
		return t.entryInLocked(0, now)
	case t.returnBy.OK:
		return t.returnBy.Value.Add(t.started.ObserveDelay).Sub(now)
	}

	return t.started.ObserveDelay - t.playedLocked(now)
}

func (t *observerTimeline) entryInLocked(i int, now time.Time) time.Duration {
	return t.entries[i].sinceStart + t.started.ObserveDelay - t.playedLocked(now)
}

func (t *observerTimeline) isFromBeforeRestart(from int, now time.Time) bool {
	t.mu.Lock()
	defer t.mu.Unlock()

	return t.returnBy.OK && from > t.shownLocked(now)
}

type observedWait struct {
	due     play.Option[time.Time]
	changed <-chan struct{}
}

func (t *observerTimeline) observe(from int, now time.Time) (Observation, observedWait) {
	t.mu.Lock()
	defer t.mu.Unlock()

	cutoff := now.Add(-t.started.ObserveDelay)
	shownSinceStart := t.playedLocked(now) - t.started.ObserveDelay
	last := t.shownLocked(now)
	first := min(from, last)

	seen := Observation{
		Game:        t.started.copied(),
		AvailableIn: max(0, t.firstEntryInLocked(now)),
		Records:     slices.Clip(t.content[t.contentEndLocked(first):t.contentEndLocked(last)]),
		Next:        last,
		Ended:       last == len(t.entries) && t.endedAt.OK && !t.endedAt.Value.After(cutoff),
	}
	for i, entry := range t.entries[first:last] {
		sticker, isSticker := t.stickers[first+i]
		if !isSticker {
			continue
		}

		sticker.Age = shownSinceStart - entry.sinceStart
		seen.Stickers = append(seen.Stickers, sticker)
	}

	var wait observedWait
	switch {
	case t.frozenAt.OK:
		wait.changed = t.changed
	case last < len(t.entries):
		wait.due = play.Some(now.Add(t.entryInLocked(last, now)))
	case t.endedAt.OK:
		wait.due = play.Some(t.endedAt.Value.Add(t.started.ObserveDelay))
	default:
		wait.changed = t.changed
	}

	return seen, wait
}

func (o Observation) brings() bool {
	return len(o.Records) > 0 || len(o.Stickers) > 0 || o.Ended
}

// Observe shows gameID's entries from from on as each gets old enough, or an empty Observation as a
// heartbeat, until its end is shown or ctx is done; false when the game is not observed or from predates a restart.
func (m *Manager) Observe(ctx context.Context, gameID string, from int, show func(Observation)) bool {
	t := m.observedTimeline(gameID, m.cfg.Clock.Now())
	if t == nil || t.isFromBeforeRestart(from, m.cfg.Clock.Now()) {
		return false
	}

	quietUntil := m.cfg.Clock.Now()
	for ctx.Err() == nil {
		now := m.cfg.Clock.Now()
		seen, wait := t.observe(from, now)
		if seen.brings() || !now.Before(quietUntil) {
			show(seen)
			quietUntil = now.Add(observedHeartbeat)
		}

		if seen.Ended {
			return true
		}

		from = seen.Next
		wakeAt := quietUntil
		if wait.due.OK && wait.due.Value.Before(wakeAt) {
			wakeAt = wait.due.Value
		}

		m.waitForObserved(ctx, wakeAt, wait.changed)
	}

	return true
}

func (m *Manager) waitForObserved(ctx context.Context, wakeAt time.Time, changed <-chan struct{}) {
	due := make(chan struct{})
	stop := m.cfg.Clock.AfterFunc(wakeAt.Sub(m.cfg.Clock.Now()), func() { close(due) })
	defer stop()

	select {
	case <-due:
	case <-changed:
	case <-ctx.Done():
	}
}

func (m *Manager) observedTimeline(gameID string, now time.Time) *observerTimeline {
	m.mu.Lock()
	defer m.mu.Unlock()

	m.sweepObservedLocked(now)
	if entry := m.observed[gameID]; entry != nil {
		return entry.timeline
	}

	return nil
}

func (m *Manager) sweepObservedLocked(now time.Time) {
	for id, entry := range m.observed {
		if entry.expiresAt.OK && !entry.expiresAt.Value.After(now) {
			delete(m.observed, id)
		}
	}
}
