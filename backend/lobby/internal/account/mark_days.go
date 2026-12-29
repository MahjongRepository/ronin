package account

import (
	"cmp"
	"context"
	"database/sql"
	"encoding/binary"
	"errors"
	"fmt"
	"maps"
	"slices"

	"github.com/MahjongRepository/ronin/backend/internal/achievements"
)

const firstMarkID = 5000

var errBadMarkDays = errors.New("stored days of visits and lessons are malformed")

func (s accountState) unlockDays() achievements.Days {
	days := maps.Clone(s.Games.Days)
	maps.Copy(days, s.MarkDays)

	return days
}

// dateNewMarks gives today's day to the visit and lesson achievements that are unlocked and have none, those
// unlocked before the days were kept included.
func (a *Accounts) dateNewMarks(ctx context.Context, tx *sql.Tx, userID string, state *accountState) error {
	dated := maps.Clone(state.MarkDays)
	unlocked := achievements.Evaluate(achievements.Progress{}, state.Visits, state.FinishedLessons).Unlocked
	for _, id := range unlockedCatalogueIDs(unlocked) {
		if _, isDated := dated[id]; !isDated {
			dated[id] = int(a.today())
		}
	}

	if len(dated) == len(state.MarkDays) {
		return nil
	}

	_, err := tx.ExecContext(ctx, "UPDATE achievement_marks SET unlock_days = ? WHERE user_id = ?", encodeMarkDays(dated), userID)
	if err != nil {
		return fmt.Errorf("date visit and lesson achievements: %w", err)
	}

	state.MarkDays = dated
	return nil
}

// encodeMarkDays writes a pair of varints per achievement in the order of their days: its id and the days
// since the pair before. Unlike a game's, these days cannot be rebuilt, so they carry their ids.
func encodeMarkDays(days achievements.Days) []byte {
	ids := slices.SortedFunc(maps.Keys(days), func(a, b int) int { return cmp.Or(days[a]-days[b], a-b) })
	encoded, previous := []byte{}, achievements.EpochDay20261101
	for _, id := range ids {
		encoded = binary.AppendUvarint(encoded, uint64(id-firstMarkID))
		encoded = binary.AppendVarint(encoded, int64(days[id]-previous))
		previous = days[id]
	}

	return encoded
}

func decodeMarkDays(encoded []byte) (achievements.Days, error) {
	days, day := achievements.Days{}, achievements.EpochDay20261101
	for len(encoded) > 0 {
		id, idSize := binary.Uvarint(encoded)
		if idSize <= 0 {
			return nil, errBadMarkDays
		}

		gap, gapSize := binary.Varint(encoded[idSize:])
		if gapSize <= 0 {
			return nil, errBadMarkDays
		}

		day += int(gap)
		days[firstMarkID+int(id)] = day
		encoded = encoded[idSize+gapSize:]
	}

	return days, nil
}
