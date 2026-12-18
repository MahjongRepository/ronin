package socket

import (
	"encoding/json"
	"errors"
	"time"
	"unicode/utf8"
)

const (
	ChatMaxLength = 1000

	RateLimited    = "rate_limited"
	InvalidMessage = "Invalid message"
	binaryFrame    = "Binary frames are not supported"
	tooLarge       = "Message too large"
	invalidJSON    = "Invalid JSON"

	messageRate  = 5.0
	messageBurst = 10.0
)

// RateLimit is one connection's token bucket for the frames it sends: 5 a second, bursts of 10.
type RateLimit struct {
	tokens     float64
	lastRefill time.Time
}

func NewRateLimit() *RateLimit {
	return &RateLimit{tokens: messageBurst, lastRefill: time.Now()}
}

func (b *RateLimit) Allow(now time.Time) bool {
	b.tokens = min(messageBurst, b.tokens+now.Sub(b.lastRefill).Seconds()*messageRate)
	b.lastRefill = now
	if b.tokens < 1 {
		return false
	}

	b.tokens--
	return true
}

// FrameProblem answers the error the client is told for a frame Receive refused or one that is not
// JSON, or "" for a JSON frame.
func FrameProblem(data []byte, receiveErr error) string {
	switch {
	case errors.Is(receiveErr, ErrBinaryFrame):
		return binaryFrame
	case errors.Is(receiveErr, ErrTooLarge):
		return tooLarge
	case !json.Valid(data):
		return invalidJSON
	}

	return ""
}

func IsChatText(text string) bool {
	length := utf8.RuneCountInString(text)
	if length < 1 || length > ChatMaxLength {
		return false
	}

	for _, r := range text {
		if (r < 0x20 && r != '\t' && r != '\n' && r != '\r') || r == 0x7f {
			return false
		}
	}

	return true
}
