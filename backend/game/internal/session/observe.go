package session

import (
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

type Observation struct {
	Game        StartedGame
	AvailableIn time.Duration
	Records     []wire.Map
	Stamps      []time.Duration
	Stickers    []ObservedSticker
	Next        int
	Cutoff      time.Duration
	Ended       bool
}

type ObservedSticker struct {
	Stamp     time.Duration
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
}

type stampedRecord struct {
	stamp   time.Time
	record  wire.Map
	sticker play.Option[ObservedSticker]
}

type observerEntry struct {
	timeline  *observerTimeline
	expiresAt play.Option[time.Time]
}

func newObserverTimeline(started StartedGame) *observerTimeline {
	return &observerTimeline{started: started}
}

func (t *observerTimeline) follow(log *messaging.ReplayLog, stamp time.Time) {
	t.mu.Lock()
	defer t.mu.Unlock()

	records := log.RecordsSince(t.followed)
	for _, record := range records {
		t.entries = append(t.entries, stampedRecord{stamp: stamp, record: seedless(record)})
	}

	t.followed += len(records)
}

func (t *observerTimeline) annotate(sticker ObservedSticker, stamp time.Time) {
	t.mu.Lock()
	defer t.mu.Unlock()

	sticker.Stamp = stamp.Sub(t.started.StartedAt)
	t.entries = append(t.entries, stampedRecord{stamp: stamp, sticker: play.Some(sticker)})
}

func seedless(record wire.Map) wire.Map {
	if _, seeded := record.Get(wire.KeySeed); !seeded {
		return record
	}

	return slices.DeleteFunc(slices.Clone(record), func(f wire.Field) bool { return f.Key == wire.KeySeed })
}

func (t *observerTimeline) seal(endedAt time.Time) {
	t.mu.Lock()
	defer t.mu.Unlock()

	t.endedAt = play.Some(endedAt)
}

func (t *observerTimeline) observe(from int, now time.Time, delay time.Duration) Observation {
	t.mu.Lock()
	defer t.mu.Unlock()

	cutoff := now.Add(-delay)
	first := min(from, len(t.entries))
	last := first
	for last < len(t.entries) && !t.entries[last].stamp.After(cutoff) {
		last++
	}

	var records []wire.Map
	var stamps []time.Duration
	var stickers []ObservedSticker
	for _, entry := range t.entries[first:last] {
		if entry.sticker.OK {
			stickers = append(stickers, entry.sticker.Value)
			continue
		}

		records = append(records, entry.record)
		stamps = append(stamps, entry.stamp.Sub(t.started.StartedAt))
	}

	next := max(from, last)
	sinceStart := cutoff.Sub(t.started.StartedAt)
	return Observation{
		Game:        t.started,
		AvailableIn: max(0, -sinceStart),
		Records:     records,
		Stamps:      stamps,
		Stickers:    stickers,
		Next:        next,
		Cutoff:      sinceStart,
		Ended:       t.endedAt.OK && !t.endedAt.Value.After(cutoff) && next == len(t.entries),
	}
}

func (m *Manager) Observe(gameID string, from int) (Observation, bool) {
	now := m.cfg.Clock.Now()
	t := m.observedTimeline(gameID, now)
	if t == nil {
		return Observation{}, false
	}

	return t.observe(from, now, m.cfg.ObserveDelay), true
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
