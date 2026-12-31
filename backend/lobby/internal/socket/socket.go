// Package socket serves the lobby's WebSockets: the prologue that holds a socket under its credential
// before the accept, a queued writer per socket, and the keepalive.
package socket

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"runtime/debug"
	"sync"
	"sync/atomic"
	"time"
	"uuid"

	"github.com/coder/websocket"

	"github.com/MahjongRepository/ronin/backend/lobby/internal/account"
)

const (
	readLimit         = 8192
	maxTextBytes      = 4096
	pingInterval      = 20 * time.Second
	pingTimeout       = 20 * time.Second
	sendQueueLimit    = 256
	receiveQueueLimit = 1
	sendDeadline      = 10 * time.Second
)

const (
	StatusRefused           websocket.StatusCode = 4000
	StatusRevoked           websocket.StatusCode = 4001
	ReplacedByNewConnection                      = "replaced_by_new_connection"
	revokedReason                                = "credential_revoked"
	shutdownStatus                               = websocket.StatusServiceRestart
)

var (
	ErrGone        = errors.New("the socket is gone")
	ErrBinaryFrame = errors.New("a binary frame on a JSON text socket")
	ErrTooLarge    = errors.New("a text frame over 4096 bytes")
)

// Server admits the lobby's sockets and closes them all at shutdown. Safe for concurrent use.
type Server struct {
	accounts *account.Accounts
	log      *slog.Logger
	pages    pages

	mu      sync.Mutex
	closing bool
	open    map[*Conn]struct{}
	served  sync.WaitGroup
}

func NewServer(accounts *account.Accounts, logger *slog.Logger) *Server {
	return &Server{accounts: accounts, log: logger, pages: pages{newest: map[string]string{}}, open: map[*Conn]struct{}{}}
}

// Serve upgrades the handshake and runs serve until it returns; the socket is held under p's credential
// from before the accept, so a revocation cuts it off at any point and one revoked meanwhile is not served.
func (s *Server) Serve(w http.ResponseWriter, r *http.Request, p *account.Principal, serve func(*Conn)) {
	c := newConn(p, s.log)
	c.readPage(r)
	remove, live, err := s.accounts.HoldSocket(r.Context(), p, c.revoke)
	defer remove()

	switch {
	case err != nil && r.Context().Err() != nil:
		return
	case err != nil:
		c.log.Error("recheck the socket's credential", "error", err)
		http.Error(w, http.StatusText(http.StatusInternalServerError), http.StatusInternalServerError)
		return
	case !live:
		http.Error(w, http.StatusText(http.StatusForbidden), http.StatusForbidden)
		return
	}

	if !s.track(c) {
		http.Error(w, http.StatusText(http.StatusServiceUnavailable), http.StatusServiceUnavailable)
		return
	}
	defer s.untrack(c)

	ws, err := websocket.Accept(w, r, &websocket.AcceptOptions{
		InsecureSkipVerify: true,
		CompressionMode:    websocket.CompressionDisabled,
	})
	if err != nil {
		c.log.Info("websocket peer gone before its accept", "error", err)
		return
	}

	ws.SetReadLimit(readLimit)
	c.ws, c.ctx = ws, context.WithoutCancel(r.Context())
	var helpers sync.WaitGroup
	helpers.Go(func() { c.dropOnPanic("reader", c.read) })
	helpers.Go(func() { c.dropOnPanic("writer", c.write) })
	helpers.Go(func() { c.dropOnPanic("pinger", c.ping) })
	defer helpers.Wait()
	defer c.stop()

	if !c.isCutOff() {
		serve(c)
	}
}

func (s *Server) track(c *Conn) bool {
	s.mu.Lock()
	defer s.mu.Unlock()

	if s.closing {
		return false
	}

	s.open[c] = struct{}{}
	s.served.Add(1)
	return true
}

func (s *Server) untrack(c *Conn) {
	s.mu.Lock()
	defer s.mu.Unlock()

	delete(s.open, c)
	s.served.Done()
}

func (s *Server) ConnectedPeople() []string {
	s.mu.Lock()
	defer s.mu.Unlock()

	var userIDs []string
	for c := range s.open {
		if !c.Principal.IsBot {
			userIDs = append(userIDs, c.Principal.UserID)
		}
	}

	return userIDs
}

// Shutdown closes every open socket with 1012 and waits for their handlers until ctx is done.
func (s *Server) Shutdown(ctx context.Context) error {
	s.mu.Lock()
	s.closing = true
	open := make([]*Conn, 0, len(s.open))
	for c := range s.open {
		open = append(open, c)
	}
	s.mu.Unlock()

	for _, c := range open {
		c.Close(shutdownStatus, "")
	}

	drained := make(chan struct{})
	go func() {
		s.served.Wait()
		close(drained)
	}()

	select {
	case <-drained:
		return nil
	case <-ctx.Done():
		return ctx.Err()
	}
}

type closeFrame struct {
	code   websocket.StatusCode
	reason string
}

type incoming struct {
	typ  websocket.MessageType
	data []byte
}

// Conn is one lobby socket. Sends and closes only enqueue for its writer; the close is the last frame, and
// an overflowing queue or a send stalled past its deadline drops the socket without one.
type Conn struct {
	ID          string
	Principal   *account.Principal
	PageID      string
	IsReturning bool

	ws  *websocket.Conn
	ctx context.Context
	log *slog.Logger

	queue      chan []byte
	received   chan incoming
	cutOff     chan struct{}
	cutOffOnce sync.Once
	stopped    chan struct{}
	writerDone chan struct{}

	mu         sync.Mutex
	closed     bool
	closeFrame closeFrame

	revoked           atomic.Bool
	clientCloseStatus atomic.Int32
}

func newConn(p *account.Principal, logger *slog.Logger) *Conn {
	id := uuid.New().String()
	c := &Conn{
		ID:         id,
		Principal:  p,
		log:        logger.With("connection_id", id, "username", p.Username),
		queue:      make(chan []byte, sendQueueLimit),
		received:   make(chan incoming, receiveQueueLimit),
		cutOff:     make(chan struct{}),
		stopped:    make(chan struct{}),
		writerDone: make(chan struct{}),
	}
	c.clientCloseStatus.Store(-1)
	return c
}

func Usernames(conns []*Conn) []string {
	names := make([]string, len(conns))
	for i, c := range conns {
		names[i] = c.Principal.Username
	}

	return names
}

// SendJSON encodes v and queues it; dropped once the socket closed or was dropped.
func (c *Conn) SendJSON(v any) {
	data, err := json.Marshal(v)
	if err != nil {
		c.log.Error("encode a socket message", "error", err)
		return
	}

	c.Send(data)
}

// Send queues one encoded JSON message, which the caller must not change afterwards; it is dropped
// once the socket closed or was dropped, so one encoding may be sent to many sockets.
func (c *Conn) Send(data []byte) {
	if data == nil {
		data = []byte{}
	}

	c.mu.Lock()
	defer c.mu.Unlock()

	if c.closed || c.isCutOff() {
		return
	}

	c.enqueueLocked(data)
}

// Close queues the close frame as the socket's last; later sends and closes are dropped.
func (c *Conn) Close(code websocket.StatusCode, reason string) {
	c.mu.Lock()
	defer c.mu.Unlock()

	if c.closed || c.isCutOff() {
		return
	}

	c.closed = true
	c.closeFrame = closeFrame{code: code, reason: reason}
	var nilMarksClose []byte
	c.enqueueLocked(nilMarksClose)
}

func (c *Conn) enqueueLocked(data []byte) {
	select {
	case c.queue <- data:
	default:
		c.log.Warn("websocket send queue full, dropping the connection")
		c.terminate()
	}
}

func drainQueue(queue chan []byte) {
	for {
		select {
		case <-queue:
		default:
			return
		}
	}
}

func (c *Conn) revoke() {
	c.mu.Lock()
	defer c.mu.Unlock()

	if c.isCutOff() {
		return
	}

	drainQueue(c.queue)
	c.closeFrame = closeFrame{code: StatusRevoked, reason: revokedReason}
	var nilMarksClose []byte
	c.queue <- nilMarksClose
	c.closed = true
	c.revoked.Store(true)
	c.markCutOff()
}

// EndStatus answers how the socket ended once Receive reported ErrGone: StatusRevoked for a revoked
// credential, else the close code the client sent, or -1 when it sent none.
func (c *Conn) EndStatus() websocket.StatusCode {
	if c.revoked.Load() {
		return StatusRevoked
	}

	return websocket.StatusCode(c.clientCloseStatus.Load())
}

// Receive waits for the client's next text frame: ErrBinaryFrame or ErrTooLarge for a frame it
// refuses, ErrGone once the socket is gone, revoked or dropped.
func (c *Conn) Receive() ([]byte, error) {
	if c.isCutOff() {
		return nil, c.gone()
	}

	select {
	case <-c.cutOff:
		return nil, c.gone()
	case frame, ok := <-c.received:
		switch {
		case !ok:
			return nil, ErrGone
		case frame.typ != websocket.MessageText:
			return nil, ErrBinaryFrame
		case len(frame.data) > maxTextBytes:
			return nil, ErrTooLarge
		}

		return frame.data, nil
	}
}

func (c *Conn) gone() error {
	if !c.revoked.Load() {
		for range c.received {
		}
	}

	return ErrGone
}

func (c *Conn) isCutOff() bool {
	select {
	case <-c.cutOff:
		return true
	default:
		return false
	}
}

func (c *Conn) markCutOff() {
	c.cutOffOnce.Do(func() { close(c.cutOff) })
}

func (c *Conn) terminate() {
	c.markCutOff()
	_ = c.ws.CloseNow()
}

func (c *Conn) dropOnPanic(helper string, run func()) {
	defer func() {
		if r := recover(); r != nil {
			c.log.Error("websocket helper failed, dropping the connection", "helper", helper, "panic", r,
				"stack", string(debug.Stack()))
			c.terminate()
		}
	}()

	run()
}

func (c *Conn) read() {
	defer close(c.received)

	pings := NewRateLimit()
	for {
		typ, data, err := c.ws.Read(c.ctx)
		if err != nil {
			c.clientCloseStatus.Store(int32(websocket.CloseStatus(err)))
			return
		}

		if typ == websocket.MessageText && string(data) == pingFrame {
			if pings.Allow(time.Now()) {
				c.Send([]byte(pongFrame))
			}

			continue
		}

		select {
		case c.received <- incoming{typ: typ, data: data}:
		case <-c.stopped:
		}
	}
}

func (c *Conn) write() {
	defer close(c.writerDone)

	for {
		select {
		case <-c.stopped:
			return
		case data := <-c.queue:
			if data == nil {
				c.mu.Lock()
				last := c.closeFrame
				c.mu.Unlock()

				_ = c.ws.Close(last.code, last.reason)
				return
			}

			if !c.writeMessage(data) {
				return
			}
		}
	}
}

func (c *Conn) writeMessage(data []byte) bool {
	ctx, cancel := context.WithTimeout(c.ctx, sendDeadline)
	defer cancel()

	err := c.ws.Write(ctx, websocket.MessageText, data)
	if err == nil {
		return true
	}

	if errors.Is(err, context.DeadlineExceeded) {
		c.log.Warn("websocket send blocked past its deadline, dropping the connection")
	} else {
		c.log.Info("websocket peer gone, dropping the connection")
	}

	c.terminate()
	return false
}

func (c *Conn) ping() {
	ticker := time.NewTicker(pingInterval)
	defer ticker.Stop()

	for {
		select {
		case <-c.stopped:
			return
		case <-ticker.C:
		}

		ctx, cancel := context.WithTimeout(c.ctx, pingTimeout)
		err := c.ws.Ping(ctx)
		cancel()
		if err != nil {
			c.terminate()
			return
		}
	}
}

func (c *Conn) stop() {
	c.mu.Lock()
	closeQueued := c.closed
	c.closed = true
	c.mu.Unlock()

	if closeQueued {
		deadline := time.NewTimer(sendDeadline)
		select {
		case <-c.writerDone:
		case <-deadline.C:
		}

		deadline.Stop()
	}

	close(c.stopped)
	_ = c.ws.CloseNow()
}
