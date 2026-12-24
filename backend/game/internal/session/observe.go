package session

import (
	"context"
	"slices"
	"sync"
	"time"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
	"github.com/MahjongRepository/ronin/backend/game/internal/messaging"
	"github.com/MahjongRepository/ronin/backend/game/internal/wire"
	"github.com/MahjongRepository/ronin/backend/internal/character"
)

const DefaultObserveDelay = 5 * time.Minute

const observedRetention = time.Minute

const observedHeartbeat = 15 * time.Second

type Observation struct {
	Game        StartedGame
	AvailableIn time.Duration
	Records     []wire.Map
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
	started StartedGame

	mu       sync.Mutex
	entries  []stampedRecord
	followed int
	endedAt  play.Option[time.Time]
	changed  chan struct{}
}

type stampedRecord struct {
	stamp   time.Time
	record  wire.Map
	sticker *ObservedSticker
}

type observerEntry struct {
	timeline  *observerTimeline
	expiresAt play.Option[time.Time]
}

func newObserverTimeline(started StartedGame) *observerTimeline {
	return &observerTimeline{started: started, changed: make(chan struct{})}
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

	for record := range log.RecordsBetween(t.followed, upTo) {
		t.entries = append(t.entries, stampedRecord{stamp: stamp, record: withoutSecrets(record)})
	}

	t.followed = upTo
	t.announceLocked()
}

func (t *observerTimeline) annotate(sticker ObservedSticker, stamp time.Time) {
	t.mu.Lock()
	defer t.mu.Unlock()

	t.entries = append(t.entries, stampedRecord{stamp: stamp, sticker: &sticker})
	t.announceLocked()
}

func withoutSecrets(record wire.Map) wire.Map {
	isSecret := func(f wire.Field) bool { return wire.IsSecretFromObservers(f.Key) }
	if !slices.ContainsFunc(record, isSecret) {
		return record
	}

	return slices.DeleteFunc(slices.Clone(record), isSecret)
}

func (t *observerTimeline) seal(endedAt time.Time) {
	t.mu.Lock()
	defer t.mu.Unlock()

	t.endedAt = play.Some(endedAt)
	t.announceLocked()
}

type observedWait struct {
	due     play.Option[time.Time]
	changed <-chan struct{}
}

func (t *observerTimeline) observe(from int, now time.Time) (Observation, observedWait) {
	t.mu.Lock()
	defer t.mu.Unlock()

	cutoff := now.Add(-t.started.ObserveDelay)
	first := min(from, len(t.entries))
	last := first
	for last < len(t.entries) && !t.entries[last].stamp.After(cutoff) {
		last++
	}

	seen := Observation{
		Game:        t.started.copied(),
		AvailableIn: max(0, t.started.StartedAt.Sub(cutoff)),
		Next:        last,
		Ended:       last == len(t.entries) && t.endedAt.OK && !t.endedAt.Value.After(cutoff),
	}
	for _, entry := range t.entries[first:last] {
		if entry.sticker == nil {
			seen.Records = append(seen.Records, entry.record)
			continue
		}

		sticker := *entry.sticker
		sticker.Age = cutoff.Sub(entry.stamp)
		seen.Stickers = append(seen.Stickers, sticker)
	}

	var wait observedWait
	switch {
	case last < len(t.entries):
		wait.due = play.Some(t.entries[last].stamp.Add(t.started.ObserveDelay))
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
// heartbeat, until its end is shown or ctx is done; false when the game is not observed.
func (m *Manager) Observe(ctx context.Context, gameID string, from int, show func(Observation)) bool {
	t := m.observedTimeline(gameID, m.cfg.Clock.Now())
	if t == nil {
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
