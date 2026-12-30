package wire

import (
	"encoding/hex"
	"errors"
	"reflect"
	"strings"
	"testing"
)

func hexBytes(t *testing.T, text string) []byte {
	t.Helper()
	content, err := hex.DecodeString(text)
	if err != nil {
		t.Fatalf("hex %q: %v", text, err)
	}

	return content
}

func nested(depth int) Value {
	var v Value = Int(1)
	for range depth {
		v = Array{v}
	}

	return v
}

func TestDecode_WhenAFloatIsSentAsFloat32_ShouldReadItAsAFloat(t *testing.T) {
	decoded, err := Decode(hexBytes(t, "8152ca41a00000"))

	want := Map{{Key: KeyWaitElapsed, Value: Float(20)}}
	if err != nil || !reflect.DeepEqual(decoded, want) {
		t.Errorf("Decode(float32 20) = %v, %v; want %v", decoded, err, want)
	}
}

func TestDecode_WhenTheBytesBreakTheMessageRules_ShouldRefuseWithADecodeError(t *testing.T) {
	tests := []struct {
		name    string
		content []byte
		message string
	}{
		{"no bytes", nil, ""},
		{"reserved type", hexBytes(t, "8101c1"), ""},
		{"extension", hexBytes(t, "8101c70100"), ""},
		{"fixed extension", hexBytes(t, "8101d40100"), ""},
		{"truncated map", hexBytes(t, "8201"), ""},
		{"truncated float32", hexBytes(t, "8152ca41"), ""},
		{"truncated float64", hexBytes(t, "8152cb40"), ""},
		{"truncated uint16", hexBytes(t, "8101cd01"), ""},
		{"truncated int32", hexBytes(t, "8101d20101"), ""},
		{"truncated length", hexBytes(t, "811fd9"), ""},
		{"truncated string", hexBytes(t, "811fa3616263"[:10]), ""},
		{"truncated binary", hexBytes(t, "813cc40301"), ""},
		{"integer above int64", hexBytes(t, "8101cfffffffffffffffff"), ""},
		{"invalid UTF-8", hexBytes(t, "811fa1ff"), ""},
		{"string too long", append(hexBytes(t, "811fdb00010001"), strings.Repeat("a", 65537)...), ""},
		{"binary too long", append(hexBytes(t, "813cc600010001"), make([]byte, 65537)...), ""},
		{"array too long", append(hexBytes(t, "813cdc0401"), make([]byte, 1025)...), ""},
		{"map too long", hexBytes(t, "813cde0101"), "map of 257 exceeds 256"},
		{"string map too long", hexBytes(t, "8135de0101"), "map of 257 exceeds 256"},
		{"array item truncated", hexBytes(t, "813c92cd"), ""},
		{"nesting too deep", appendValue(nil, Map{{Key: KeyMyTiles, Value: nested(maxNesting)}}), ""},
		{"data past the message", hexBytes(t, "81010200"), ""},
		{"not a map", hexBytes(t, "920102"), ""},
		{"boolean key", hexBytes(t, "81c301"), ""},
		{"string key", hexBytes(t, "81a17401"), ""},
		{"key truncated", hexBytes(t, "81cd"), ""},
		{"key past the registry", hexBytes(t, "81ccc801"), ""},
		{"replay-only key", hexBytes(t, "8100a3302e35"), ""},
		{"duplicate key", hexBytes(t, "8201010102"), ""},
		{"integer seat key", hexBytes(t, "813581000001"), ""},
		{"score map key truncated", hexBytes(t, "813581d9"), ""},
		{"score map value truncated", hexBytes(t, "813581a130cd"), ""},
		{"score map value not an integer", hexBytes(t, "813581a130c3"), ""},
		{"score map key not a seat", hexBytes(t, "813581a13401"), ""},
		{"score map key not canonical", hexBytes(t, "813581a2303001"), ""},
		{"score map seat twice", hexBytes(t, "813582a13001a13002"), ""},
		{"score map not a map", hexBytes(t, "813501"), ""},
		{"too large", append(hexBytes(t, "81dd"), make([]byte, MaxMessageBytes)...), ""},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			t.Run(tc.name, func(t *testing.T) {
				decoded, err := Decode(tc.content)
				decodeErr, isType := errors.AsType[DecodeError](err)
				if !isType || !strings.Contains(decodeErr.Error(), tc.message) {
					t.Errorf("Decode(%s) = %v, %v; want a DecodeError", tc.name, decoded, err)
				}
			})
		})
	}
}

func TestEncode_WhenALiveMessageHoldsAWallOrItsSalt_ShouldRefuseIt(t *testing.T) {
	for _, secret := range []Field{{Key: KeyWall, Value: Array{Int(0)}}, {Key: KeyWallSalt, Value: Str("salt")}} {
		content, err := Encode(Map{{Key: KeyEventType, Value: Int(EventRoundStarted)}, secret})
		if err == nil {
			t.Errorf("Encode of a message holding %v = %x, want it refused", secret.Key, content)
		}
	}
}
