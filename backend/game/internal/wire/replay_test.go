package wire

import (
	"bytes"
	"errors"
	"os"
	"reflect"
	"slices"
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

const everySwitch = play.VariationWideUma | play.VariationNoTobi | play.VariationNoAgariyame |
	play.VariationNoExtension | play.VariationSplitTies | play.VariationSingleYakuman | play.VariationTripleRonAborts |
	play.VariationNoOka

func TestRulesSettings_ShouldNameEachRulesetsProfileAndVariedRulesAndLoadItBack(t *testing.T) {
	start, _ := play.VaryStartingScore(30000)
	tests := []struct {
		name    string
		ruleset play.Ruleset
		want    string
	}{
		{name: "ronin 4p", ruleset: play.RulesetRonin4P, want: "82a2696405a96f7665727269646573" + "80"},
		{name: "ronin 3p", ruleset: play.RulesetRonin3P, want: "82a2696406a96f7665727269646573" + "80"},
		{name: "tenhou 4p", ruleset: play.RulesetTenhou4P, want: "82a2696402a96f7665727269646573" + "80"},
		{name: "tenhou 3p", ruleset: play.RulesetTenhou3P, want: "82a2696404a96f7665727269646573" + "80"},
		{name: "rrc 4p", ruleset: play.RulesetRRC4P, want: "82a2696403a96f7665727269646573" + "80"},
		{name: "rrc 3p", ruleset: play.RulesetRRC3P, want: "82a2696407a96f7665727269646573" + "80"},
		{name: "ronin 4p tonpusen", ruleset: play.RulesetRonin4PTonpusen, want: "82a2696408a96f7665727269646573" + "80"},
		{name: "ronin 3p tonpusen", ruleset: play.RulesetRonin3PTonpusen, want: "82a2696409a96f7665727269646573" + "80"},
		{
			name: "ronin 4p with every rule varied", ruleset: play.RulesetRonin4P.With(start | everySwitch),
			want: "82a2696405a96f7665727269646573" + "89" +
				"ae7374617274696e675f73636f7265cd7530" + "a3756d61a533302f3130" + "a36f6b61c2" + "a4746f6269c2" + "a961676172697961" + "6d65c2" +
				"ab65787472615f726f756e64c2" + "aa73706c69745f74696573c3" + "ae646f75626c655f79616b756d616ec2" +
				"af747269706c655f726f6e5f64726177c3",
		},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			got := appendValue(nil, RulesSettings(tc.ruleset))
			if want := hexBytes(t, tc.want); !bytes.Equal(got, want) {
				t.Errorf("RulesSettings(%d) = %x, want %x", tc.ruleset, got, want)
			}

			if loaded, ok := RulesetOf(RulesSettings(tc.ruleset)); !ok || loaded != tc.ruleset {
				t.Errorf("RulesetOf(RulesSettings(%d)) = %d, %t, want %d, true", tc.ruleset, loaded, ok, tc.ruleset)
			}
		})
	}
}

func TestEncodeReplay_WhenADealHoldsItsWallAndHashButNoSalt_ShouldRefuseIt(t *testing.T) {
	records := goldenRecords(t, readJSONFile(t, replayGoldenPath))
	deal := slices.IndexFunc(records, func(record Map) bool {
		event, _ := record.Get(KeyEventType)
		return event == Int(EventRoundStarted)
	})
	records[deal] = append(records[deal], Field{Key: KeyWall, Value: Array{Int(0)}}, Field{Key: KeyWallHash, Value: Str("hash")})

	_, err := EncodeReplay(records)

	if replayErr, ok := errors.AsType[ReplayError](err); !ok || replayErr.Record != deal+1 {
		t.Errorf("EncodeReplay error = %v, want record %d refused", err, deal+1)
	}
}

func TestRulesetOf_WhenTheOverridesAreNoneItsProfileTakes_ShouldRefuseThem(t *testing.T) {
	startAt := func(score int) StrField { return StrField{Key: "starting_score", Value: Int(score)} }
	noTobi := StrField{Key: "tobi", Value: Bool(false)}
	tests := []struct {
		name      string
		profile   int
		overrides StrMap
	}{
		{"an unknown rule", Ronin4PRulesProfileID, StrMap{{Key: "kiriage", Value: Bool(true)}}},
		{"an unknown value", Ronin4PRulesProfileID, StrMap{{Key: "uma", Value: Str("15/5")}}},
		{"the profile's own value", Ronin4PRulesProfileID, StrMap{{Key: "tobi", Value: Bool(true)}}},
		{"the profile's own starting score", Ronin4PRulesProfileID, StrMap{startAt(25000)}},
		{"a starting score too low to win from", Ronin4PRulesProfileID, StrMap{startAt(9900)}},
		{"a starting score too high", Ronin4PRulesProfileID, StrMap{startAt(100100)}},
		{"a starting score in broken hundreds", Ronin4PRulesProfileID, StrMap{startAt(30050)}},
		{"two starting scores", Ronin4PRulesProfileID, StrMap{startAt(12800), startAt(25600)}},
		{"a rule named twice", Ronin4PRulesProfileID, StrMap{noTobi, noTobi}},
		{"a sanma profile", Ronin3PRulesProfileID, StrMap{noTobi}},
		{"the migrated profile", MigratedRulesProfileID, StrMap{noTobi}},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			settings := StrMap{{Key: "id", Value: Int(tc.profile)}, {Key: "overrides", Value: tc.overrides}}
			if got, ok := RulesetOf(settings); ok {
				t.Errorf("RulesetOf(%v) = %d, want it refused", settings, got)
			}

			if validateSettings(settings) == nil {
				t.Errorf("validateSettings(%v) = nil, want an error", settings)
			}
		})
	}
}
