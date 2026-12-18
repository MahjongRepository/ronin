package wire

import (
	"bytes"
	"encoding/hex"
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

func TestAppendValue_WhenAnIntAndAFloatHoldOneNumber_ShouldEncodeTheIntAsAnIntegerAndTheFloatAsFloat64(t *testing.T) {
	message := Map{{Key: KeyBankSeconds, Value: Int(20)}, {Key: KeyTimerSettings, Value: Map{{Key: KeyBankSeconds, Value: Float(20)}}}}

	got := appendValue(nil, message)

	if want := hexBytes(t, "824c146b814ccb4034000000000000"); !bytes.Equal(got, want) {
		t.Errorf("appendValue(%v) = %x, want %x", message, got, want)
	}
}
