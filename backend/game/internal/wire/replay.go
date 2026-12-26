package wire

import (
	"errors"
	"fmt"
	"strconv"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
)

const ReplayVersion = "0.7-dev"

const ReplaySeedBytes = 96

const MaxReplayBytes = 16 * 1024 * 1024

const replayBytesPerRecord = 12

const MigratedRulesProfileID = 1

const (
	Tenhou4PRulesProfileID        = 2
	RRC4PRulesProfileID           = 3
	Tenhou3PRulesProfileID        = 4
	Ronin4PRulesProfileID         = 5
	Ronin3PRulesProfileID         = 6
	RRC3PRulesProfileID           = 7
	Ronin4PTonpusenRulesProfileID = 8
	Ronin3PTonpusenRulesProfileID = 9
)

const noRulesProfile = 0

func rulesProfileOf(ruleset play.Ruleset) Int {
	switch ruleset.Base() {
	case play.RulesetRonin4P:
		return Ronin4PRulesProfileID
	case play.RulesetRonin3P:
		return Ronin3PRulesProfileID
	case play.RulesetTenhou4P:
		return Tenhou4PRulesProfileID
	case play.RulesetTenhou3P:
		return Tenhou3PRulesProfileID
	case play.RulesetRRC4P:
		return RRC4PRulesProfileID
	case play.RulesetRRC3P:
		return RRC3PRulesProfileID
	case play.RulesetRonin4PTonpusen:
		return Ronin4PTonpusenRulesProfileID
	case play.RulesetRonin3PTonpusen:
		return Ronin3PTonpusenRulesProfileID
	}

	return noRulesProfile
}

// RulesetOf returns the ruleset a game recorded with settings plays again under; false for the
// migrated profile, which no ruleset reproduces, and for any unknown profile or override.
func RulesetOf(settings StrMap) (play.Ruleset, bool) {
	id, _ := settings.Get("id")
	base, known := rulesetOfProfile(id)
	recorded, _ := settings.Get("overrides")
	overrides, _ := recorded.(StrMap)
	variations, valid := variationsOf(overrides)
	if !known || !valid || (variations != 0 && !base.TakesVariations()) {
		return 0, false
	}

	return base.With(variations), true
}

func rulesetOfProfile(id Value) (play.Ruleset, bool) {
	switch id {
	case Int(Ronin4PRulesProfileID):
		return play.RulesetRonin4P, true
	case Int(Ronin3PRulesProfileID):
		return play.RulesetRonin3P, true
	case Int(Tenhou4PRulesProfileID):
		return play.RulesetTenhou4P, true
	case Int(Tenhou3PRulesProfileID):
		return play.RulesetTenhou3P, true
	case Int(RRC4PRulesProfileID):
		return play.RulesetRRC4P, true
	case Int(RRC3PRulesProfileID):
		return play.RulesetRRC3P, true
	case Int(Ronin4PTonpusenRulesProfileID):
		return play.RulesetRonin4PTonpusen, true
	case Int(Ronin3PTonpusenRulesProfileID):
		return play.RulesetRonin3PTonpusen, true
	}

	return 0, false
}

func GameTypeOf(ruleset play.Ruleset) GameType {
	if ruleset.Length() == play.Tonpusen {
		return GameTonpusen
	}

	return GameHanchan
}

func GameModeOf(ruleset play.Ruleset) play.Option[GameMode] {
	switch ruleset.Table() {
	case tile.ThreePlayer:
		return play.Some(GameModeSanma)
	case tile.FourPlayer:
	}

	return play.Option[GameMode]{}
}

var replayKeys = keySet(func(k Key) bool {
	return k <= KeyYakuYakumanCount || k == KeyShownHands || k == KeyPlace || k == KeyCharacter ||
		k == KeySeatControlReason || k == KeyPaysHonba || k == KeyGameMode ||
		k == KeyWallHash || k == KeyWall || k == KeyWallSalt
})

var replayProfile = profile{
	keys:   &replayKeys,
	replay: true,
	limits: limits{str: 4096, bin: ReplaySeedBytes, array: 4096, mapN: 128},
}

var (
	ErrNoVersionRecord = errors.New("replay is missing its version record")
	ErrReplayTooLarge  = errors.New("replay exceeds " + strconv.Itoa(MaxReplayBytes) + " bytes")
)

type ReplayError struct {
	Record     int
	Offset     int
	Incomplete bool
	Err        error
}

func (e ReplayError) Error() string {
	position := "replay record " + strconv.Itoa(e.Record) + " at byte " + strconv.Itoa(e.Offset)
	if e.Incomplete {
		return "incomplete " + position
	}

	return position + ": " + e.Err.Error()
}

func (e ReplayError) Unwrap() error {
	return e.Err
}

type UnsupportedVersionError struct {
	Version Value
}

func (e UnsupportedVersionError) Error() string {
	if s, ok := e.Version.(Str); ok {
		return "unsupported replay version " + strconv.Quote(string(s))
	}

	return "the first record is no version record"
}

func RulesSettings(ruleset play.Ruleset) StrMap {
	return StrMap{
		{Key: "id", Value: rulesProfileOf(ruleset)},
		{Key: "overrides", Value: overridesOf(ruleset.Variations())},
	}
}

func VersionRecord() Map {
	return Map{{Key: KeyReplayVersion, Value: Str(ReplayVersion)}}
}

func EncodeReplay(records []Map) ([]byte, error) {
	if len(records) == 0 {
		return nil, ErrNoVersionRecord
	}

	content := make([]byte, 0, len(records)*replayBytesPerRecord)
	for i, record := range records {
		err := validateRecord(record, i+1)
		if err != nil {
			return nil, ReplayError{Record: i + 1, Offset: len(content), Err: err}
		}

		content = appendValue(content, record)
	}

	return content, nil
}

type ObserverVersion bool

const (
	WithoutVersionRecord ObserverVersion = false
	WithVersionRecord    ObserverVersion = true
)

func EncodeObserverRecords(records []Map, version ObserverVersion) ([]byte, error) {
	var content []byte
	if version == WithVersionRecord {
		content = appendValue(content, VersionRecord())
	}

	for i, record := range records {
		err := validateObserverRecord(record)
		if err != nil {
			return nil, ReplayError{Record: i + 1, Offset: len(content), Err: err}
		}

		content = appendValue(content, record)
	}

	return content, nil
}

func EncodeStrMap(m StrMap) []byte {
	return appendValue(nil, m)
}

func DecodeStrMap(content []byte) (StrMap, error) {
	d := decoder{data: content, limits: limits{
		str:   replayProfile.limits.str,
		bin:   MaxReplayBytes,
		array: replayProfile.limits.array,
		mapN:  replayProfile.limits.mapN,
	}}
	v, err := d.value(0, strKeys)
	if err != nil {
		return nil, err
	}

	m, ok := v.(StrMap)
	if !ok || d.pos != len(content) {
		return nil, errors.New("expected one map with string keys")
	}

	return m, nil
}

func DecodeReplay(content []byte) ([]Map, error) {
	records, err := decodeRecords(content, validateRecord)
	if err != nil {
		return nil, err
	}

	return records, nil
}

func DecodeRecords(content []byte) ([]Map, error) {
	return decodeRecords(content, func(record Map, _ int) error {
		return replayProfile.validate(record, 0)
	})
}

func decodeRecords(content []byte, check func(record Map, position int) error) ([]Map, error) {
	if len(content) > MaxReplayBytes {
		return nil, ErrReplayTooLarge
	}

	var records []Map
	d := decoder{data: content, limits: replayProfile.limits}
	for d.pos < len(content) {
		start := d.pos
		record, err := d.record()
		if err == nil {
			err = check(record, len(records)+1)
		}

		if err != nil {
			return records, ReplayError{
				Record:     len(records) + 1,
				Offset:     start,
				Incomplete: errors.Is(err, errTruncated),
				Err:        err,
			}
		}

		records = append(records, record)
	}

	if len(records) == 0 {
		return nil, ErrNoVersionRecord
	}

	return records, nil
}

func validateRecord(record Map, position int) error {
	if position == 1 {
		return validateVersionRecord(record)
	}

	err := replayProfile.validate(record, 0)
	if err != nil {
		return err
	}

	err = validateReplayEvent(record, eventFields)
	if err != nil {
		return err
	}

	return validateStoredWall(record)
}

func validateStoredWall(record Map) error {
	_, hasWall := record.Get(KeyWall)
	_, hasSalt := record.Get(KeyWallSalt)
	_, hasHash := record.Get(KeyWallHash)
	if hasSalt != hasWall || hasHash != hasWall {
		return errors.New("a stored deal holds its wall, salt and hash, or none of them")
	}

	return nil
}

func validateObserverRecord(record Map) error {
	for _, f := range record {
		if IsSecretFromObservers(f.Key) {
			return fmt.Errorf("an observer record holds no %s", f.Key)
		}
	}

	err := replayProfile.validate(record, 0)
	if err != nil {
		return err
	}

	return validateReplayEvent(record, observerEventFields)
}

func IsSecretFromObservers(k Key) bool {
	return k == KeySeed || k == KeyWall || k == KeyWallSalt
}

func validateVersionRecord(record Map) error {
	version, _ := record.Get(KeyReplayVersion)
	if len(record) != 1 || version != Str(ReplayVersion) {
		return UnsupportedVersionError{Version: version}
	}

	return nil
}

func validateSeed(v Value) error {
	seed, ok := v.(Bin)
	if !ok || len(seed) != ReplaySeedBytes {
		return fmt.Errorf("a seed must be %d bytes of binary data", ReplaySeedBytes)
	}

	return nil
}

func validateSettings(v Value) error {
	settings, ok := v.(StrMap)
	id, hasID := settings.Get("id")
	overrides, hasOverrides := settings.Get("overrides")
	if !ok || len(settings) != 2 || !hasID || !hasOverrides {
		return errors.New("the rules envelope must hold an id and its overrides, nothing else")
	}

	recorded, ok := overrides.(StrMap)
	if !ok {
		return errors.New("the rules overrides must be a string-keyed map")
	}

	if _, known := RulesetOf(settings); !known && (id != Int(MigratedRulesProfileID) || len(recorded) != 0) {
		return errors.New("unknown rules profile or overrides")
	}

	return nil
}
