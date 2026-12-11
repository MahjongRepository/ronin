package wire

import "testing"

func TestKeyString_ShouldNameTheKeyOrGiveItsNumber(t *testing.T) {
	tests := []struct {
		key  Key
		want string
	}{
		{KeyEventType, "EVENT_TYPE"},
		{KeyShownHands, "SHOWN_HANDS"},
		{Key(keyCount), "Key(121)"},
	}
	for _, tc := range tests {
		t.Run(tc.want, func(t *testing.T) {
			if got := tc.key.String(); got != tc.want {
				t.Errorf("Key(%d).String() = %q, want %q", tc.key, got, tc.want)
			}
		})
	}
}
