package achievements_test

import (
	"errors"
	"maps"
	"slices"
	"testing"

	"github.com/MahjongRepository/ronin/backend/internal/achievements"
)

func gameWith(slots ...achievements.Slot) achievements.Game {
	game := achievements.Game{Place: 4}
	for _, slot := range slots {
		game.Counts[slot]++
	}

	return game
}

func storedAndRead(t *testing.T, record achievements.Record) achievements.Record {
	t.Helper()

	read, err := achievements.DecodeRecord(record.Encode())
	if err != nil {
		t.Fatalf("DecodeRecord: %v", err)
	}

	if read.Progress != record.Progress {
		t.Errorf("progress read back = %v, want %v", read.Progress, record.Progress)
	}

	return read
}

func TestRecord_WhenGamesOnSeveralDaysUnlock_ShouldKeepTheDayOfEachThroughEveryStoredCopy(t *testing.T) {
	const day = 20_800
	var record achievements.Record
	for _, played := range []struct {
		game achievements.Game
		day  int
	}{
		{gameWith(achievements.SlotHonitsu), day},
		{gameWith(achievements.SlotJunchan), day},
		{gameWith(achievements.SlotHonitsu), day + 1},
		{gameWith(achievements.SlotRyanpeikou), day + 200},
		{gameWith(achievements.SlotChinitsu), day + 201},
		{gameWith(achievements.SlotHaku), day + 20_000},
	} {
		added, _ := record.Add(played.game, played.day)
		record = storedAndRead(t, added)
	}

	want := achievements.Days{
		4015: day, 2013: day, 2072: day, 4044: day + 1, 2073: day + 200, 2016: day + 201, 2034: day + 20_000,
	}
	if !maps.Equal(record.Days, want) {
		t.Errorf("days = %v, want %v", record.Days, want)
	}

	fourYakuParts := []int{2013, 2072, 2073, 2016}
	if got, isKnown := record.Days.Latest(fourYakuParts); got != day+201 || !isKnown {
		t.Errorf("day of the set = %d, %v; want its last part's %d", got, isKnown, day+201)
	}

	if _, isKnown := record.Days.Latest([]int{2013, 2014}); isKnown {
		t.Error("a set with a part of unknown day has a day")
	}
}

func TestRecord_WhenItsDaysFollowAnotherCatalogue_ShouldKeepTheProgressAndDateOnlyNewUnlocks(t *testing.T) {
	record, _ := achievements.Record{}.Add(gameWith(achievements.SlotHaku, achievements.SlotRon), 20_800)
	progress, days := record.Encode()
	days[0]++

	other, err := achievements.DecodeRecord(progress, days)
	if err != nil || other.Progress != record.Progress || len(other.Days) != 0 {
		t.Fatalf("record of another catalogue = %v, %v; want its progress without days", other, err)
	}

	added, unlocks := other.Add(gameWith(achievements.SlotChun), 20_801)
	if len(unlocks) != 1 || unlocks[0].ID != 2044 {
		t.Fatalf("unlocks = %v, want 2044 alone", unlocks)
	}

	if got, want := storedAndRead(t, added).Days, (achievements.Days{2044: 20_801}); !maps.Equal(got, want) {
		t.Errorf("days = %v, want %v", got, want)
	}
}

func TestDecodeRecord_WhenAColumnIsDamaged_ShouldRefuseIt(t *testing.T) {
	var record achievements.Record
	for i, slot := range []achievements.Slot{achievements.SlotHaku, achievements.SlotChun, achievements.SlotHatsu} {
		record, _ = record.Add(gameWith(slot), 20_800+i)
	}

	progress, days := record.Encode()
	tooManySlots := slices.Repeat([]byte{1}, int(achievements.SlotCount)+1)
	for name, tc := range map[string]struct {
		progress, days []byte
		want           error
	}{
		"progress cut inside a number": {append(slices.Clone(progress), 0x80), days, achievements.ErrBadProgress},
		"zeros past the last slot":     {[]byte{1, 0, 120}, nil, achievements.ErrBadProgress},
		"more slots than known":        {tooManySlots, nil, achievements.ErrBadProgress},
		"days cut short":               {progress, days[:len(days)-1], achievements.ErrBadDays},
		"days without their unlocks":   {nil, days, achievements.ErrBadDays},
	} {
		if _, err := achievements.DecodeRecord(tc.progress, tc.days); !errors.Is(err, tc.want) {
			t.Errorf("%s: error = %v, want %v", name, err, tc.want)
		}
	}
}
