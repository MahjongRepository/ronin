package bots

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"os"
	"os/exec"
	"syscall"
	"time"
)

const stderrGrace = time.Second

type worker struct {
	cmd      *exec.Cmd
	requests *os.File
	replies  *os.File
	lines    *bufio.Reader
	exited   chan struct{}
	exit     error
}

type stderrLog struct {
	log *slog.Logger
}

func (l stderrLog) Write(text []byte) (int, error) {
	l.log.Warn("bot worker stderr", "text", string(bytes.TrimSpace(text)))
	return len(text), nil
}

func spawn(ctx context.Context, path string, log *slog.Logger) (*worker, error) {
	childInput, requests, err := os.Pipe()
	if err != nil {
		return nil, err
	}

	replies, childOutput, err := os.Pipe()
	if err != nil {
		return nil, errors.Join(err, childInput.Close(), requests.Close())
	}

	cmd := exec.CommandContext(ctx, path)
	cmd.Stdin, cmd.Stdout = childInput, childOutput
	cmd.Stderr = stderrLog{log: log}
	cmd.WaitDelay = stderrGrace
	cmd.Env = []string{}
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}

	err = cmd.Start()
	_, _ = childInput.Close(), childOutput.Close()
	if err != nil {
		return nil, errors.Join(err, requests.Close(), replies.Close())
	}

	w := &worker{
		cmd: cmd, requests: requests, replies: replies, lines: bufio.NewReader(replies), exited: make(chan struct{}),
	}
	go func() {
		defer close(w.exited)
		w.exit = cmd.Wait()
	}()

	return w, nil
}

func (w *worker) hello(watchdog time.Duration) ([]Level, error) {
	var reply helloReply
	err := w.exchange(helloRequest{Type: "hello", Protocol: protocolVersion}, &reply, watchdog)
	if err != nil {
		return nil, fmt.Errorf("bot worker handshake: %w", err)
	}

	if reply.Error != "" || reply.Protocol != protocolVersion {
		return nil, fmt.Errorf("bot worker handshake: want protocol %d, got %+v", protocolVersion, reply)
	}

	return reply.Levels, nil
}

func (w *worker) exchange(request, reply any, watchdog time.Duration) error {
	line, err := json.Marshal(request)
	if err != nil {
		return err
	}

	deadline := time.Now().Add(watchdog)
	err = errors.Join(w.requests.SetWriteDeadline(deadline), w.replies.SetReadDeadline(deadline))
	if err != nil {
		return err
	}

	_, err = w.requests.Write(append(line, '\n'))
	if errors.Is(err, syscall.EPIPE) {
		return fmt.Errorf("%w: %w", errWorkerHungUp, err)
	}

	if err != nil {
		return err
	}

	line, err = w.lines.ReadBytes('\n')
	if errors.Is(err, io.EOF) {
		return fmt.Errorf("%w: read the reply: %w", errWorkerHungUp, err)
	}

	if err != nil {
		return fmt.Errorf("read the reply: %w", err)
	}

	decoder := json.NewDecoder(bytes.NewReader(line))
	decoder.DisallowUnknownFields()
	err = decoder.Decode(reply)
	if err != nil {
		return fmt.Errorf("reply %q: %w", line, err)
	}

	return nil
}

func (w *worker) hasExited() bool {
	select {
	case <-w.exited:
		return true
	default:
		return false
	}
}

func (w *worker) exitReason() error {
	if w.exit == nil {
		return errWorkerExited
	}

	return fmt.Errorf("%w: %w", errWorkerExited, w.exit)
}

func (w *worker) stopAfter(failure error) error {
	w.stop()
	if errors.Is(failure, errWorkerHungUp) {
		return fmt.Errorf("%w: %w", failure, w.exitReason())
	}

	return failure
}

func (w *worker) stop() {
	_ = w.cmd.Process.Kill()
	<-w.exited
	_, _ = w.requests.Close(), w.replies.Close()
}
