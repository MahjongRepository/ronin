package socket

import (
	"encoding/json"
	"errors"
	"time"
	"unicode/utf8"

	"github.com/MahjongRepository/ronin/backend/lobby/internal/web"
)

const (
	ChatMaxLength = 1000

	RateLimited    = "rate_limited"
	InvalidMessage = "Invalid message"
	binaryFrame    = "Binary frames are not supported"
	tooLarge       = "Message too large"
	invalidJSON    = "Invalid JSON"

	pingFrame = `{"type":"ping"}`
	pongFrame = `{"type":"pong"}`

	messageRate  = 5.0
	messageBurst = 10.0
)

func NewRateLimit() *web.TokenBucket {
	return web.NewTokenBucket(messageRate, messageBurst, time.Now())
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
