package wire

import (
	"bytes"
	"errors"
	"os"
	"reflect"
	"testing"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
)

const legacyChankanAddedPath = "testdata/legacy/chankan_added.msgpack"

func TestDecodeReplay_WhenTheReplayIsOfVersion04Dev_ShouldRefuseItsFirstRecord(t *testing.T) {
	content, err := os.ReadFile(legacyChankanAddedPath)
	if err != nil {
		t.Fatalf("read %s: %v", legacyChankanAddedPath, err)
	}

	_, err = DecodeReplay(content)

	replayErr, isReplayErr := errors.AsType[ReplayError](err)
	versionErr, isVersionErr := errors.AsType[UnsupportedVersionError](err)
	if !isReplayErr || replayErr.Record != 1 || replayErr.Offset != 0 || !isVersionErr ||
		versionErr.Version != Str("0.4-dev") {
		t.Errorf("DecodeReplay(legacy) = %v; want record 1 refused for version 0.4-dev", err)
	}
}

func TestDecodeRecords_WhenTheReplayIsOfVersion04Dev_ShouldReadEveryRecord(t *testing.T) {
	content, err := os.ReadFile(legacyChankanAddedPath)
	if err != nil {
		t.Fatalf("read %s: %v", legacyChankanAddedPath, err)
	}

	records, err := DecodeRecords(content)

	if err != nil || len(records) != 15 || !reflect.DeepEqual(records[0], Map{{Key: KeyReplayVersion, Value: Str("0.4-dev")}}) {
		t.Fatalf("DecodeRecords(legacy) = %d records, first %v, error %v; want 15 from the 0.4-dev version record", len(records), records[:1], err)
	}

	if got := appendRecords(records); !bytes.Equal(got, content) {
		t.Errorf("records re-encode to %x, want the file's bytes %x", got, content)
	}
}

func appendRecords(records []Map) []byte {
	var content []byte
	for _, record := range records {
		content = appendValue(content, record)
	}

	return content
}

func TestReplaySettings_ShouldNameEachRulesetsProfileWithoutOverridesAndLoadItBack(t *testing.T) {
	tests := []struct {
		name    string
		ruleset play.Ruleset
		want    string
	}{
		{name: "tenhou", ruleset: play.RulesetTenhou, want: "82a2696402a96f7665727269646573" + "80"},
		{name: "rrc", ruleset: play.RulesetRRC, want: "82a2696403a96f7665727269646573" + "80"},
		{name: "sanma", ruleset: play.RulesetSanma, want: "82a2696404a96f7665727269646573" + "80"},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			got := appendValue(nil, ReplaySettings(tc.ruleset))
			if want := hexBytes(t, tc.want); !bytes.Equal(got, want) {
				t.Errorf("ReplaySettings(%d) = %x, want %x", tc.ruleset, got, want)
			}

			if loaded, ok := RulesetOfProfile(RulesProfileOf(tc.ruleset)); !ok || loaded != tc.ruleset {
				t.Errorf("RulesetOfProfile(RulesProfileOf(%d)) = %d, %t, want %d, true", tc.ruleset, loaded, ok, tc.ruleset)
			}
		})
	}
}
