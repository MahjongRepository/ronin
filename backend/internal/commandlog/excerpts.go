package commandlog

import (
	"bytes"
	"fmt"
	"strings"
)

const maxHeadBytes = 1024

type head struct {
	content []byte
	dropped int
}

func (h *head) Write(p []byte) (int, error) {
	kept := min(len(p), maxHeadBytes-len(h.content))
	h.content = append(h.content, p[:kept]...)
	h.dropped += len(p) - kept
	return len(p), nil
}

func (h *head) String() string {
	text := strings.ToValidUTF8(string(bytes.TrimSpace(h.content)), "")
	if h.dropped == 0 {
		return text
	}

	return fmt.Sprintf("%s ... (%d more bytes)", text, h.dropped)
}

type lastLine struct {
	content []byte
}

func (l *lastLine) Write(p []byte) (int, error) {
	l.content = append(l.content, p...)
	ended := bytes.TrimRight(l.content, "\n")
	l.content = l.content[bytes.LastIndexByte(ended, '\n')+1:]
	return len(p), nil
}

func (l *lastLine) String() string {
	return string(bytes.TrimSpace(l.content))
}
