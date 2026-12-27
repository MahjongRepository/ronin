package commandlog

import (
	"bytes"
	"strings"
)

const maxHeadBytes = 1024

type head struct {
	content []byte
}

func (h *head) Write(p []byte) (int, error) {
	room := maxHeadBytes - len(h.content)
	h.content = append(h.content, p[:min(len(p), room)]...)
	return len(p), nil
}

func (h *head) String() string {
	return strings.ToValidUTF8(string(bytes.TrimSpace(h.content)), "")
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
