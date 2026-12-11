package migrate_test

import (
	"bytes"
	"path/filepath"
	"slices"
	"testing"

	"github.com/MahjongRepository/ronin/backend/game_v2/internal/migrate"
	"github.com/MahjongRepository/ronin/backend/game_v2/internal/wire"
)

const currentReplaysDir = "../../../../frontend/game_v2/src/fixtures/replays"

func withoutFuriten(t *testing.T, content []byte) ([]wire.Map, int) {
	t.Helper()
	records, err := wire.DecodeReplay(content)
	if err != nil {
		t.Fatalf("DecodeReplay: %v", err)
	}

	stripped := slices.DeleteFunc(slices.Clone(records), func(record wire.Map) bool {
		event, _ := record.Get(wire.KeyEventType)
		return event == wire.Int(wire.EventFuriten)
	})
	return stripped, len(records) - len(stripped)
}

func encodeReplay(t *testing.T, records []wire.Map) []byte {
	t.Helper()
	content, err := wire.EncodeReplay(records)
	if err != nil {
		t.Fatalf("EncodeReplay: %v", err)
	}

	return content
}

func beforeFuriten(content []byte) []byte {
	return bytes.Replace(content, []byte(wire.ReplayVersion), []byte("0.6-dev"), 1)
}

func TestRewrite_WhenAGameReplays_ShouldWriteTheFuritenLinesTheServerRecords(t *testing.T) {
	for _, name := range []string{"eager_game", "double_ron_on_honba"} {
		t.Run(name, func(t *testing.T) {
			want := readFile(t, filepath.Join(currentReplaysDir, name+".msgpack"))
			records, lines := withoutFuriten(t, want)
			if lines == 0 {
				t.Fatal("the recording has no furiten lines")
			}

			got, err := migrate.Rewrite(beforeFuriten(encodeReplay(t, records)))
			if err != nil {
				t.Fatalf("Rewrite: %v", err)
			}

			if !bytes.Equal(got.Content, want) || got.NotReplayed != nil || got.FuritenLines != lines {
				t.Errorf("Rewrite = %x with %d lines, not replayed: %v; want %x with %d lines",
					got.Content, got.FuritenLines, got.NotReplayed, want, lines)
			}
		})
	}
}

func TestRewrite_WhenAGameDoesNotReplayMoveForMove_ShouldSaveItAtTheCurrentVersionWithoutFuritenLines(t *testing.T) {
	records, _ := withoutFuriten(t, readFile(t, filepath.Join(currentReplaysDir, "eager_game.msgpack")))
	at := lastOf(t, records[1:], wire.EventDraw) + 1
	records[at] = with(records[at], wire.KeyTilesRemaining, wire.Int(intField(t, records[at], wire.KeyTilesRemaining)+1))
	want := encodeReplay(t, records)

	got, err := migrate.Rewrite(beforeFuriten(want))
	if err != nil {
		t.Fatalf("Rewrite: %v", err)
	}

	if !bytes.Equal(got.Content, want) || got.NotReplayed == nil || got.FuritenLines != 0 {
		t.Errorf("Rewrite = %x with %d lines, not replayed: %v; want %x with no lines, not replayed",
			got.Content, got.FuritenLines, got.NotReplayed, want)
	}
}
