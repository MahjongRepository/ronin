package migrate_test

import (
	"bytes"
	"errors"
	"path/filepath"
	"reflect"
	"slices"
	"testing"

	"github.com/MahjongRepository/ronin/backend/game_v2/internal/migrate"
	"github.com/MahjongRepository/ronin/backend/game_v2/internal/wire"
)

func sharedKeysRecords(t *testing.T, name string) []wire.Map {
	t.Helper()
	records, err := wire.DecodeRecords(readFile(t, filepath.Join(sharedKeysDir, name+".msgpack")))
	if err != nil {
		t.Fatalf("DecodeRecords(%s): %v", name, err)
	}

	return records
}

func encodeEach(t *testing.T, head []byte, records []wire.Map) []byte {
	t.Helper()
	content := slices.Clone(head)
	for _, record := range records {
		encoded, err := wire.Encode(record)
		if err != nil {
			t.Fatalf("encode %v: %v", record, err)
		}

		content = append(content, encoded...)
	}

	return content
}

func TestRewrite_WhenTheReplayIsOfALaterOldVersion_ShouldMatchTheSameGamesRewriteFrom04Dev(t *testing.T) {
	for _, c := range []struct {
		dir, name      string
		wantTransforms []migrate.Transform
	}{
		{sharedKeysDir, "ai_replacements", []migrate.Transform{migrate.TransformOwnKeys}},
		{sharedKeysDir, "pao", []migrate.Transform{migrate.TransformOwnKeys}},
		{beforeFuritenDir, "ai_replacements", nil},
		{beforeFuritenDir, "pao", nil},
	} {
		path := filepath.Join(c.dir, c.name+".msgpack")
		t.Run(path, func(t *testing.T) {
			rewritten, err := migrate.Rewrite(readFile(t, path))
			if err != nil {
				t.Fatalf("Rewrite: %v", err)
			}

			if want := readFile(t, filepath.Join(rewrittenDir, c.name+".msgpack")); !bytes.Equal(rewritten.Content, want) {
				t.Errorf("Rewrite = %x, want %x", rewritten.Content, want)
			}

			if !slices.Equal(rewritten.Transforms, c.wantTransforms) {
				t.Errorf("transforms = %v, want %v", rewritten.Transforms, c.wantTransforms)
			}
		})
	}
}

func TestRewrite_WhenARonsWinnerHasAPao_ShouldGiveItsPaoHonbaItsOwnKeyAndKeepTheHonbaBonus(t *testing.T) {
	records := sharedKeysRecords(t, "pao")
	at := lastOf(t, records, wire.EventRoundEnd)
	tsumo := records[at]
	win := tsumo
	for _, k := range []wire.Key{
		wire.KeyEventType, wire.KeyResultType, wire.KeyRiichiSticks, wire.KeyDealer, wire.KeyDoraIndicators,
		wire.KeyWinningTile, wire.KeyScores,
	} {
		win = without(win, k)
	}

	ron := with(tsumo, wire.KeyResultType, wire.Int(wire.ResultRon))
	ron = with(with(ron, wire.KeyLoserSeat, wire.Int(0)), wire.KeyWinners, wire.Array{win})
	for _, k := range []wire.Key{wire.KeyPaoSeat, wire.KeyPaoLiability, wire.KeyHonbaBonus} {
		ron = without(ron, k)
	}

	head := legacyHead(t, readFile(t, filepath.Join(sharedKeysDir, "pao.msgpack")))
	rewritten := rewriteRecords(t, encodeEach(t, head, append(slices.Clone(records[2:at]), ron)))

	winners := arrayField(t, rewritten[at], wire.KeyWinners)
	gotWin, _ := winners[0].(wire.Map)
	liability := mapField(t, win, wire.KeyPaoLiability)
	paysHonba, _ := liability.Get(wire.KeyHonbaBonus)
	got := mapField(t, gotWin, wire.KeyPaoLiability)
	want := with(without(liability, wire.KeyHonbaBonus), wire.KeyPaysHonba, paysHonba)
	gotHonba, _ := got.Get(wire.KeyPaysHonba)
	if _, shared := got.Get(wire.KeyHonbaBonus); shared || len(got) != len(want) || gotHonba != paysHonba {
		t.Errorf("pao liability = %v, want %v", got, want)
	}

	if !reflect.DeepEqual(without(gotWin, wire.KeyPaoLiability), without(win, wire.KeyPaoLiability)) {
		t.Errorf("win = %v, want %v but its pao liability", gotWin, win)
	}
}

func TestRewrite_WhenASharedKeySitsInAFieldOfAnotherType_ShouldRefuseItAsAnUnknownShape(t *testing.T) {
	content := readFile(t, filepath.Join(sharedKeysDir, "pao.msgpack"))
	records := sharedKeysRecords(t, "pao")
	at := lastOf(t, records, wire.EventRoundEnd)
	tsumo := without(without(records[at], wire.KeyPaoSeat), wire.KeyPaoLiability)
	tests := []struct {
		name  string
		field wire.Field
	}{
		{name: "winners that are no array", field: wire.Field{Key: wire.KeyWinners, Value: wire.Int(12345)}},
		{name: "a winner that is no map", field: wire.Field{Key: wire.KeyWinners, Value: wire.Array{wire.Int(12345)}}},
		{name: "a pao liability that is no map", field: wire.Field{Key: wire.KeyPaoLiability, Value: wire.Int(12345)}},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			edited := slices.Clone(records[2:])
			edited[at-2] = with(tsumo, tc.field.Key, tc.field.Value)

			_, err := migrate.Rewrite(encodeEach(t, legacyHead(t, content), edited))
			rewriteErr, ok := errors.AsType[migrate.RewriteError](err)
			if !ok || rewriteErr.Kind != migrate.FailureShape {
				t.Errorf("Rewrite error = %v, want a %s", err, migrate.FailureShape)
			}
		})
	}
}
