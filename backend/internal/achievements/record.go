package achievements

import (
	"encoding/binary"
	"errors"
	"fmt"
	"hash/crc32"
	"maps"
	"math/bits"
	"slices"
)

const EpochDay20261101 = 20758

var (
	ErrBadProgress = errors.New("stored achievement progress is malformed")
	ErrBadDays     = errors.New("stored achievement days are malformed")
)

// Days holds the UTC day, since the Unix epoch, on which each achievement was unlocked. One whose day is
// unknown is absent, and so is one made of parts: its day is Latest of them.
type Days map[int]int

// Latest is the last of the days of ids, and false when any of them is unknown.
func (d Days) Latest(ids []int) (int, bool) {
	latest := 0
	for _, id := range ids {
		day, isKnown := d[id]
		if !isKnown {
			return 0, false
		}

		latest = max(latest, day)
	}

	return latest, len(ids) > 0
}

// Record is what the finished games of one player add up to.
type Record struct {
	Progress Progress
	Days     Days
}

// Add counts a game that ended on the UTC day and names what it unlocked.
func (r Record) Add(game Game, day int) (Record, []Unlock) {
	progress := r.Progress.Add(game)
	unlocks := NewlyUnlocked(r.Progress, progress)

	days := make(Days, len(r.Days)+len(unlocks))
	maps.Copy(days, r.Days)
	for _, unlock := range unlocks {
		if slices.Contains(gameUnlockIDs, unlock.ID) {
			days[unlock.ID] = day
		}
	}

	return Record{Progress: progress, Days: days}, unlocks
}

// Encode gives the two stored columns. The days carry no ids: they follow the unlocks of the progress in the
// catalogue's order, so they are readable only beside it.
func (r Record) Encode() (progress, days []byte) {
	return r.Progress.encode(), encodeDays(unlockedByGames(r.Progress), r.Days)
}

// DecodeRecord reads what Encode wrote. Days written under another catalogue come back unknown, until
// stats-rebuild writes them again.
func DecodeRecord(progress, days []byte) (Record, error) {
	decoded, err := decodeProgress(progress)
	if err != nil {
		return Record{}, err
	}

	known, err := decodeDays(unlockedByGames(decoded), days)
	if err != nil {
		return Record{}, err
	}

	return Record{Progress: decoded, Days: known}, nil
}

func (p Progress) encode() []byte {
	encoded := []byte{}
	for slot := 0; slot < len(p); slot++ {
		if p[slot] != 0 {
			encoded = binary.AppendUvarint(encoded, uint64(p[slot]))
			continue
		}

		zeros := 1
		for slot+zeros < len(p) && p[slot+zeros] == 0 {
			zeros++
		}

		if slot+zeros == len(p) {
			break
		}

		encoded = binary.AppendUvarint(append(encoded, 0), uint64(zeros))
		slot += zeros - 1
	}

	return encoded
}

func decodeProgress(encoded []byte) (Progress, error) {
	var progress Progress
	numbers, err := readUvarints(encoded)
	if err != nil {
		return progress, fmt.Errorf("%w: %w", ErrBadProgress, err)
	}

	slot := 0
	for i := 0; i < len(numbers); i++ {
		if numbers[i] == 0 {
			i++
			if i == len(numbers) || numbers[i] > len(progress)-slot {
				return Progress{}, fmt.Errorf("%w: a run of zeros at slot %d", ErrBadProgress, slot)
			}

			slot += numbers[i]
			continue
		}

		if slot == len(progress) {
			return Progress{}, fmt.Errorf("%w: more than %d slots", ErrBadProgress, slot)
		}

		progress[slot] = numbers[i]
		slot++
	}

	return progress, nil
}

var errCutShort = errors.New("a number is cut short or too large")

func readUvarints(encoded []byte) ([]int, error) {
	numbers := make([]int, 0, len(encoded))
	for len(encoded) > 0 {
		number, size := binary.Uvarint(encoded)
		if size <= 0 || number > 1<<31 {
			return nil, errCutShort
		}

		numbers = append(numbers, int(number))
		encoded = encoded[size:]
	}

	return numbers, nil
}

var gameUnlockIDs, gameUnlocksChecksum = listGameUnlocks()

func listGameUnlocks() ([]int, uint16) {
	var ids []int
	var rules []byte
	add := func(id, target int, r rule) {
		if r.kind == sum {
			ids = append(ids, id)
			rules = fmt.Appendln(rules, id, target, r.slots)
		}
	}

	for _, group := range catalogue {
		for _, series := range group.Series {
			for _, grade := range series.Grades {
				add(grade.ID, grade.Target, series.rule)
			}
		}

		for _, single := range group.Singles {
			add(single.ID, single.Target, single.rule)
		}
	}

	return ids, uint16(crc32.ChecksumIEEE(rules) & 0xffff)
}

func unlockedByGames(progress Progress) []int {
	unlocked := Evaluate(progress, Visits{}, Learning{}).Unlocked

	return slices.DeleteFunc(slices.Clone(gameUnlockIDs), func(id int) bool { return !unlocked.Has(id) })
}

func encodeDays(unlocked []int, days Days) []byte {
	if len(unlocked) == 0 {
		return []byte{}
	}

	offsets := make([]int, len(unlocked))
	for i, id := range unlocked {
		offsets[i] = max(days[id]-EpochDay20261101+1, 0)
	}

	distinct := slices.Compact(slices.Sorted(slices.Values(offsets)))
	encoded := binary.BigEndian.AppendUint16(nil, gameUnlocksChecksum)
	encoded = binary.AppendUvarint(encoded, uint64(len(distinct)))
	previous := 0
	for _, offset := range distinct {
		encoded = binary.AppendUvarint(encoded, uint64(offset-previous))
		previous = offset
	}

	width := indexWidth(len(distinct))
	indexes := make([]byte, packedSize(len(unlocked), width))
	for i, offset := range offsets {
		index, _ := slices.BinarySearch(distinct, offset)
		for bit := range width {
			position := i*width + bit
			indexes[position/8] |= byte(index>>bit&1) << (position % 8)
		}
	}

	return append(encoded, indexes...)
}

func decodeDays(unlocked []int, encoded []byte) (Days, error) {
	if len(encoded) == 0 {
		return Days{}, nil
	}

	if len(encoded) < 2 {
		return nil, fmt.Errorf("%w: %d bytes", ErrBadDays, len(encoded))
	}

	if binary.BigEndian.Uint16(encoded) != gameUnlocksChecksum {
		return Days{}, nil
	}

	encoded = encoded[2:]
	next := func() (int, error) {
		number, size := binary.Uvarint(encoded)
		if size <= 0 || number > 1<<31 {
			return 0, fmt.Errorf("%w: %w", ErrBadDays, errCutShort)
		}

		encoded = encoded[size:]
		return int(number), nil
	}

	count, err := next()
	if err != nil {
		return nil, err
	}

	if count == 0 || count > len(unlocked) {
		return nil, fmt.Errorf("%w: %d days for %d unlocks", ErrBadDays, count, len(unlocked))
	}

	distinct := make([]int, count)
	offset := 0
	for i := range distinct {
		gap, gapErr := next()
		if gapErr != nil {
			return nil, gapErr
		}

		offset += gap
		distinct[i] = offset
	}

	width := indexWidth(count)
	if len(encoded) != packedSize(len(unlocked), width) {
		return nil, fmt.Errorf("%w: %d bytes of indexes for %d unlocks on %d days", ErrBadDays, len(encoded), len(unlocked), count)
	}

	days := make(Days, len(unlocked))
	for i, id := range unlocked {
		index := 0
		for bit := range width {
			position := i*width + bit
			index |= int(encoded[position/8]>>(position%8)&1) << bit
		}

		if index >= count {
			return nil, fmt.Errorf("%w: day %d of %d", ErrBadDays, index, count)
		}

		if distinct[index] > 0 {
			days[id] = distinct[index] + EpochDay20261101 - 1
		}
	}

	return days, nil
}

func indexWidth(distinctDays int) int {
	return bits.Len(uint(distinctDays - 1))
}

func packedSize(count, width int) int {
	return (count*width + 7) / 8
}
