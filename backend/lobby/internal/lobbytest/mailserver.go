package lobbytest

import (
	"io"
	"mime"
	"mime/multipart"
	"net"
	"net/mail"
	"net/textproto"
	"strings"
	"testing"
	"time"

	lobbymail "github.com/MahjongRepository/ronin/backend/lobby/internal/mail"
)

const mailTimeout = 5 * time.Second

type ReceivedMail struct {
	To      string
	Subject string
	Text    string
	HTML    string
}

type MailServer struct {
	Config   lobbymail.Config
	received chan ReceivedMail
}

// NewMailServer runs an SMTP server without TLS on a loopback port; it refuses every recipient at refused.example.
func NewMailServer(tb testing.TB) *MailServer {
	tb.Helper()
	listener, err := (&net.ListenConfig{}).Listen(tb.Context(), "tcp", "127.0.0.1:0")
	if err != nil {
		tb.Fatal(err)
	}

	server := &MailServer{received: make(chan ReceivedMail, 16)}
	server.Config = lobbymail.Config{
		Host: "127.0.0.1",
		Port: listener.Addr().(*net.TCPAddr).Port,
		From: mail.Address{Name: "Ronin", Address: "no-reply@ronin.example"},
	}
	stopped := make(chan struct{})
	go func() {
		defer close(stopped)
		for {
			conn, acceptErr := listener.Accept()
			if acceptErr != nil {
				return
			}

			server.serve(tb, conn)
		}
	}()
	tb.Cleanup(func() {
		_ = listener.Close()
		<-stopped
	})
	return server
}

func (s *MailServer) serve(tb testing.TB, conn net.Conn) {
	tb.Helper()
	defer func() { _ = conn.Close() }()

	_ = conn.SetDeadline(time.Now().Add(mailTimeout))
	text := textproto.NewConn(conn)
	reply := func(line string) { _ = text.PrintfLine("%s", line) }
	reply("220 ready")
	for {
		line, err := text.ReadLine()
		if err != nil {
			return
		}

		switch verb, _, _ := strings.Cut(line, " "); {
		case verb == "RCPT" && strings.Contains(line, "@refused.example"):
			reply("550 no such user")
		case verb == "DATA":
			reply("354 go on")
			s.receive(tb, text.DotReader())
			reply("250 taken")
		case verb == "QUIT":
			reply("221 bye")
			return
		default:
			reply("250 ok")
		}
	}
}

func (s *MailServer) receive(tb testing.TB, data io.Reader) {
	tb.Helper()
	message, err := mail.ReadMessage(data)
	if err != nil {
		tb.Errorf("read a received email: %v", err)
		return
	}

	subject, err := new(mime.WordDecoder).DecodeHeader(message.Header.Get("Subject"))
	if err != nil {
		tb.Errorf("decode a received subject: %v", err)
	}

	_, params, err := mime.ParseMediaType(message.Header.Get("Content-Type"))
	if err != nil {
		tb.Errorf("read a received content type: %v", err)
	}

	parts := multipart.NewReader(message.Body, params["boundary"])
	received := ReceivedMail{To: message.Header.Get("To"), Subject: subject}
	for _, content := range []*string{&received.Text, &received.HTML} {
		part, partErr := parts.NextPart()
		if partErr != nil {
			tb.Errorf("read a part of a received email: %v", partErr)
			break
		}

		decoded, readErr := io.ReadAll(part)
		if readErr != nil {
			tb.Errorf("decode a part of a received email: %v", readErr)
		}

		*content = string(decoded)
	}

	s.received <- received
}

func (s *MailServer) Next(tb testing.TB) ReceivedMail {
	tb.Helper()
	select {
	case received := <-s.received:
		return received
	case <-time.After(mailTimeout):
		tb.Fatal("no email arrived")
		return ReceivedMail{}
	}
}

func (s *MailServer) Waiting() int {
	return len(s.received)
}
