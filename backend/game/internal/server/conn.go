package server

import (
	"context"
	"errors"
	"log/slog"
	"runtime/debug"
	"sync"
	"sync/atomic"
	"time"
	"uuid"

	"github.com/coder/websocket"

	"github.com/MahjongRepository/ronin/backend/game/internal/session"
)

const sendQueueLimit = 256

const sendDueClaimedByTimer = -1

const (
	logQueueFull    = "websocket send queue full, dropping the connection"
	logSendDeadline = "websocket send blocked past its deadline, dropping the connection"
	logPeerGone     = "websocket peer gone, dropping the connection"
	logPingTimeout  = "websocket ping unanswered, dropping the connection"
)

type closeFrame struct {
	code   websocket.StatusCode
	reason string
}

type connection struct {
	id           string
	gameID       string
	ws           *websocket.Conn
	stats        *socketStats
	log          *slog.Logger
	now          func() time.Time
	heard        hearing
	sendDeadline time.Duration

	queue      chan []byte
	terminated chan struct{}
	stopped    chan struct{}
	writerDone chan struct{}
	terminate  func()

	sendEpoch    time.Time
	sendTimer    *time.Timer
	sendDue      atomic.Int64
	sendTimedOut atomic.Bool

	firstDropReason atomic.Pointer[session.DropReason]

	mu         sync.Mutex
	closed     bool
	closeFrame closeFrame
}

func newConnection(ws *websocket.Conn, gameID string, s *Server) *connection {
	id := uuid.New().String()
	c := &connection{
		id:           id,
		gameID:       gameID,
		ws:           ws,
		stats:        &s.stats,
		log:          s.log.With("game_id", gameID, "connection_id", id),
		now:          s.cfg.Now,
		sendDeadline: s.cfg.Socket.SendDeadline,
		queue:        make(chan []byte, sendQueueLimit),
		terminated:   make(chan struct{}),
		stopped:      make(chan struct{}),
		writerDone:   make(chan struct{}),
		sendEpoch:    time.Now(),
	}
	c.terminate = sync.OnceFunc(func() {
		close(c.terminated)
		_ = c.ws.CloseNow()
	})

	return c
}

// ID returns the connection's own id, unique to it.
func (c *connection) ID() string {
	return c.id
}

// GameID returns the game id of the socket's URL.
func (c *connection) GameID() string {
	return c.gameID
}

// SilentSince returns when the peer was last heard: a frame, or its answer to the server's ping.
func (c *connection) SilentSince(now time.Time) time.Time {
	return c.heard.silentSince(now)
}

// Send queues one encoded message; it is dropped once the connection closed or was dropped.
func (c *connection) Send(readOnlyData []byte) {
	if readOnlyData == nil {
		readOnlyData = []byte{}
	}

	if c.enqueue(readOnlyData) {
		c.stats.countOut(len(readOnlyData))
	}
}

// Close queues the close frame as the connection's last item; later sends and closes are dropped.
func (c *connection) Close(code session.CloseCode, reason string) {
	if c.enqueueClose(websocket.StatusCode(code), reason) {
		c.stats.countClose(int(code))
	}
}

func (c *connection) closeForShutdown() {
	c.closeUncounted(websocket.StatusServiceRestart, "")
}

func (c *connection) closeUncounted(code websocket.StatusCode, reason string) {
	c.enqueueClose(code, reason)
}

func (c *connection) enqueue(data []byte) (accepted bool) {
	c.mu.Lock()
	defer c.mu.Unlock()

	if c.closed || c.isTerminated() {
		return false
	}

	return c.enqueueLocked(data)
}

func (c *connection) enqueueClose(code websocket.StatusCode, reason string) (accepted bool) {
	c.mu.Lock()
	defer c.mu.Unlock()

	if c.closed || c.isTerminated() {
		return false
	}

	c.closed = true
	c.closeFrame = closeFrame{code: code, reason: reason}
	var nilMarksClose []byte
	if !c.enqueueLocked(nilMarksClose) {
		return false
	}

	c.noteDrop(closeDropReason(session.CloseCode(code)))
	return true
}

func (c *connection) enqueueLocked(data []byte) (accepted bool) {
	select {
	case c.queue <- data:
		return true
	default:
		c.log.Warn(logQueueFull)
		c.noteDrop(session.DropSendBlocked)
		c.terminate()
		return false
	}
}

func closeDropReason(code session.CloseCode) session.DropReason {
	if code == session.CloseReplaced {
		return session.DropReplaced
	}

	return session.DropServerClosed
}

func (c *connection) noteDrop(reason session.DropReason) {
	c.firstDropReason.CompareAndSwap(nil, &reason)
}

// dropReason returns why the connection ended once reading it failed with readErr: what this side did
// to it first, else what the peer did.
func (c *connection) dropReason(readErr error) session.DropReason {
	switch noted := c.firstDropReason.Load(); {
	case noted != nil:
		return *noted
	case errors.Is(readErr, websocket.ErrMessageTooBig):
		return session.DropServerClosed
	case websocket.CloseStatus(readErr) != noCloseStatus:
		return session.DropClientClosed
	}

	return session.DropNetworkError
}

func (c *connection) isTerminated() bool {
	select {
	case <-c.terminated:
		return true
	default:
		return false
	}
}

func (c *connection) write(ctx context.Context) {
	defer close(c.writerDone)
	defer c.recoverAndDrop("websocket writer failed")

	withoutPerFrameTimeout := context.WithoutCancel(ctx)
	for {
		select {
		case <-c.stopped:
			return
		case <-c.terminated:
			return
		case data := <-c.queue:
			if data == nil {
				c.mu.Lock()
				last := c.closeFrame
				c.mu.Unlock()

				_ = c.ws.Close(last.code, last.reason)
				return
			}

			if !c.writeMessage(withoutPerFrameTimeout, data) {
				return
			}
		}
	}
}

func (c *connection) writeMessage(ctx context.Context, data []byte) bool {
	c.armSendDeadline()
	err := c.ws.Write(ctx, websocket.MessageBinary, data)
	c.disarmSendDeadline()
	if err == nil {
		return true
	}

	if c.sendTimedOut.Load() {
		c.log.Warn(logSendDeadline)
	} else {
		c.log.Info(logPeerGone)
	}
	c.terminate()
	return false
}

func (c *connection) armSendDeadline() {
	c.sendDue.Store(int64(time.Since(c.sendEpoch) + c.sendDeadline))
	if c.sendTimer == nil {
		c.sendTimer = time.AfterFunc(c.sendDeadline, c.dropIfSendOverdue)
		return
	}

	c.sendTimer.Reset(c.sendDeadline)
}

func (c *connection) disarmSendDeadline() {
	c.sendDue.Store(0)
	c.sendTimer.Stop()
}

func (c *connection) dropIfSendOverdue() {
	c.dropIfObservedSendOverdue(c.sendDue.Load(), time.Since(c.sendEpoch))
}

func (c *connection) dropIfObservedSendOverdue(observedDue int64, elapsed time.Duration) {
	if observedDue <= 0 || elapsed < time.Duration(observedDue) {
		return
	}

	if !c.sendDue.CompareAndSwap(observedDue, sendDueClaimedByTimer) {
		return
	}

	c.sendTimedOut.Store(true)
	c.noteDrop(session.DropSendBlocked)
	c.terminate()
}

func (c *connection) ping(ctx context.Context, interval, timeout time.Duration) {
	defer c.recoverAndDrop("websocket pinger failed")

	ticker := time.NewTicker(interval)
	defer ticker.Stop()
	for {
		select {
		case <-c.stopped:
			return
		case <-c.terminated:
			return
		case <-ticker.C:
		}

		if !c.pingOnce(ctx, timeout) {
			return
		}
	}
}

func (c *connection) pingOnce(ctx context.Context, timeout time.Duration) bool {
	ctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()

	err := c.ws.Ping(ctx)
	if err == nil {
		c.heard.hear(c.now())
		return true
	}

	if errors.Is(err, context.DeadlineExceeded) {
		c.log.Info(logPingTimeout)
		c.noteDrop(session.DropPingTimeout)
	}

	c.terminate()
	return false
}

func (c *connection) recoverAndDrop(message string) {
	if r := recover(); r != nil {
		c.log.Error(message, "panic", r, "stack", string(debug.Stack()))
		c.noteDrop(session.DropServerClosed)
		c.terminate()
	}
}

func (c *connection) stopWriter() {
	if c.stopSending() {
		deadline := time.NewTimer(c.sendDeadline)
		select {
		case <-c.writerDone:
		case <-c.terminated:
		case <-deadline.C:
		}

		deadline.Stop()
	}

	close(c.stopped)
	_ = c.ws.CloseNow()
	<-c.writerDone
}

func (c *connection) stopSending() (closeQueued bool) {
	c.mu.Lock()
	defer c.mu.Unlock()

	closeQueued = c.closed
	c.closed = true
	return closeQueued
}
