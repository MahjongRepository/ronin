package messaging

import (
	"iter"
	"slices"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
	"github.com/MahjongRepository/ronin/backend/game/internal/wire"
)

type ReplayLog struct {
	seed      engine.Seed
	roster    Roster
	aka       tile.AkaDora
	records   []wire.Map
	liveTiles int
	wallHash  play.Option[string]
}

func NewReplayLog(seed engine.Seed, roster Roster) *ReplayLog {
	return &ReplayLog{seed: seed, roster: roster}
}

func (r *ReplayLog) Collect(events []play.Emitted, table func() Table) error {
	var dealt []play.RoundStarted
	flush := func() {
		if len(dealt) > 0 {
			wall := dealt[0].SecretWall
			salt := engine.WallSalt(r.seed, dealt[0].Header.RoundNumber)
			hash := engine.WallHash(wall, r.aka, salt)
			r.records = append(r.records, append(ReplayRoundStartedPayload(dealt),
				wire.Field{Key: wire.KeyWall, Value: tilesValue(wall)},
				wire.Field{Key: wire.KeyWallSalt, Value: wire.Str(salt)},
				wire.Field{Key: wire.KeyWallHash, Value: wire.Str(hash)}))
			r.liveTiles = dealt[0].LiveTiles
			r.wallHash = play.Some(hash)
			dealt = nil
		}
	}

	for _, emitted := range events {
		if e, isDeal := emitted.Event.(play.RoundStarted); isDeal {
			dealt = append(dealt, e)
			continue
		}

		flush()

		record, kept, err := r.record(emitted.Event, table)
		if err != nil {
			return err
		}

		if kept {
			r.records = append(r.records, record)
		}
	}

	flush()
	return nil
}

func (r *ReplayLog) CurrentWallHash() play.Option[string] {
	return r.wallHash
}

func (r *ReplayLog) AddSeatControl(seat tile.Seat, reason play.Option[wire.SeatControlReason]) {
	r.records = append(r.records, ReplaySeatControlPayload(seat, reason))
}

func (r *ReplayLog) Records() []wire.Map {
	return slices.Clone(r.records)
}

func (r *ReplayLog) TakeRecords() []wire.Map {
	records := r.records
	r.records = nil
	return records
}

func (r *ReplayLog) Len() int {
	return len(r.records)
}

func (r *ReplayLog) RecordsBetween(from, to int) iter.Seq[wire.Map] {
	return slices.Values(r.records[from:to])
}

func EncodeReplayRecords(records []wire.Map) ([]byte, error) {
	return wire.EncodeReplay(append([]wire.Map{wire.VersionRecord()}, records...))
}

func (r *ReplayLog) record(event play.Event, table func() Table) (wire.Map, bool, error) {
	switch e := event.(type) {
	case play.GameStarted:
		r.aka = e.AkaDora
		return ReplayGameStartedPayload(e, r.roster, r.seed), true, nil
	case play.Drew:
		r.liveTiles = max(0, r.liveTiles-1)
		return ReplayDrawPayload(e, r.liveTiles), true, nil
	case play.DrewNotice, play.FuritenChanged, play.RoundStarted:
		return nil, false, nil
	case play.Discarded, play.RiichiDeposited, play.Called, play.NukiDeclared, play.PaoAssigned, play.DoraRevealed,
		play.RoundEnded, play.GameEnded:
	}

	record, err := EventPayload(event, table)
	return record, err == nil, err
}
