package playerstats

import (
	"encoding/json"
	"fmt"
)

const (
	counterSlots = 33
	storedParts  = 3
)

// counters lists every counter by its slot in the stored rows. Rows already hold these slots, so a new
// counter goes at the end and none is ever moved or removed; a row written before it reads it as zero.
func (s *Stats) counters() [counterSlots]*int {
	return [...]*int{
		&s.Places[0], &s.Places[1], &s.Places[2], &s.Places[3], &s.Rounds, &s.WinsRiichi, &s.WinsOpen, &s.WinsDama,
		&s.DealIns, &s.Riichi, &s.Called, &s.ScoreDelta, &s.Negative, &s.Tsumo, &s.WinPoints, &s.WinTurns,
		&s.MaxDealerRepeats, &s.ExhaustiveDraws, &s.TenpaiAtDraw, &s.DealInPoints, &s.RiichiDealIns, &s.CalledDealIns,
		&s.WinsBelowMangan, &s.WinsYakuman, &s.WinHan, &s.DealerRounds, &s.DealerWins, &s.RiichiChasing, &s.RiichiChased,
		&s.RiichiTurns, &s.WinsUradora, &s.RiichiMultiWait, &s.RiichiFuriten,
	}
}

// Stored is a Stats as the database holds it: [counters by slot, yaku, yakuman wins], without the
// last when there are none.
type Stored Stats

func (s Stored) MarshalJSON() ([]byte, error) {
	stats := Stats(s)
	counts := [counterSlots]int{}
	for slot, counter := range stats.counters() {
		counts[slot] = *counter
	}

	parts := []any{counts, stats.Yaku}
	if len(stats.Yakuman) > 0 {
		parts = append(parts, stats.Yakuman)
	}

	return json.Marshal(parts)
}

func (s *Stored) UnmarshalJSON(data []byte) error {
	var counts []int
	var stats Stats
	parts := []any{&counts, &stats.Yaku, &stats.Yakuman}
	err := json.Unmarshal(data, &parts)
	if err != nil {
		return err
	}

	if len(parts) > storedParts {
		return fmt.Errorf("stored stats have %d parts, more than the known %d", len(parts), storedParts)
	}

	err = stats.setCounters(counts)
	if err != nil {
		return err
	}

	*s = Stored(stats)
	return nil
}

// DecodeCounters reads a stored row without its yaku and yakuman wins, for the reads of every player.
func DecodeCounters(data []byte) (Stats, error) {
	var stats Stats
	var parts [1][]int
	err := json.Unmarshal(data, &parts)
	if err != nil {
		return Stats{}, err
	}

	err = stats.setCounters(parts[0])
	return stats, err
}

func (s *Stats) setCounters(counts []int) error {
	if len(counts) == 0 || len(counts) > counterSlots {
		return fmt.Errorf("stored stats have %d counters, want 1 to %d", len(counts), counterSlots)
	}

	counters := s.counters()
	for slot, count := range counts {
		*counters[slot] = count
	}

	return nil
}
