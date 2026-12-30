package messaging

import (
	"fmt"
	"slices"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
	"github.com/MahjongRepository/ronin/backend/game/internal/wire"
)

type ReplayLog struct {
	seed         engine.Seed
	roster       Roster
	aka          tile.AkaDora
	content      []byte
	observed     []byte
	observedEnds []int
	finished     int
	liveTiles    int
	wallHash     play.Option[string]
}

func NewReplayLog(seed engine.Seed, roster Roster) *ReplayLog {
	return &ReplayLog{seed: seed, roster: roster, content: wire.EncodedVersionRecord()}
}

func (r *ReplayLog) Collect(events []play.Emitted, table func() Table) error {
	var dealt []play.RoundStarted
	flush := func() error {
		if len(dealt) == 0 {
			return nil
		}

		deal := dealt
		dealt = nil
		return r.addDeal(deal)
	}

	for _, emitted := range events {
		if e, isDeal := emitted.Event.(play.RoundStarted); isDeal {
			dealt = append(dealt, e)
			continue
		}

		err := flush()
		if err != nil {
			return err
		}

		record, kept, err := r.record(emitted.Event, table)
		if err != nil {
			return err
		}

		if !kept {
			continue
		}

		err = r.add(record)
		if err != nil {
			return err
		}

		if _, roundEnded := emitted.Event.(play.RoundEnded); roundEnded {
			r.finished = r.Len()
		}
	}

	return flush()
}

func (r *ReplayLog) addDeal(dealt []play.RoundStarted) error {
	wall := dealt[0].SecretWall
	salt := engine.WallSalt(r.seed, dealt[0].Header.RoundNumber)
	hash := engine.WallHash(wall, r.aka, salt)
	r.liveTiles = dealt[0].LiveTiles
	r.wallHash = play.Some(hash)
	return r.add(append(ReplayRoundStartedPayload(dealt),
		wire.Field{Key: wire.KeyWall, Value: tilesValue(wall)},
		wire.Field{Key: wire.KeyWallSalt, Value: wire.Str(salt)},
		wire.Field{Key: wire.KeyWallHash, Value: wire.Str(hash)}))
}

func (r *ReplayLog) add(record wire.Map) error {
	content, observed, err := wire.AppendReplayRecord(r.content, r.observed, record)
	if err != nil {
		return fmt.Errorf("replay record %d after the version: %w", r.Len()+1, err)
	}

	r.content, r.observed = content, observed
	r.observedEnds = append(r.observedEnds, len(observed))
	return nil
}

func (r *ReplayLog) CurrentWallHash() play.Option[string] {
	return r.wallHash
}

func (r *ReplayLog) AddSeatControl(seat tile.Seat, reason play.Option[wire.SeatControlReason]) error {
	return r.add(ReplaySeatControlPayload(seat, reason))
}

// Records decodes the records after the version record.
func (r *ReplayLog) Records() ([]wire.Map, error) {
	records, err := wire.DecodeReplay(r.content)
	if err != nil {
		return nil, err
	}

	return records[1:], nil
}

// Content returns the encoded replay, its version record first, for reading only.
func (r *ReplayLog) Content() []byte {
	return slices.Clip(r.content)
}

// Len counts the records after the version record.
func (r *ReplayLog) Len() int {
	return len(r.observedEnds)
}

func (r *ReplayLog) FinishedRoundsLen() int {
	return r.finished
}

// Observed returns the first count records, at least one, as an observer may read them, encoded without
// the version record, and where each ends. Both are for reading only.
func (r *ReplayLog) Observed(count int) (content []byte, ends []int) {
	ends = slices.Clip(r.observedEnds[:count])
	return slices.Clip(r.observed[:ends[count-1]]), ends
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
