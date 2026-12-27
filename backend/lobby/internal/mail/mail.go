// Package mail sends the lobby's emails through one SMTP server.
package mail

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/tls"
	"errors"
	"fmt"
	"log/slog"
	"mime"
	"mime/multipart"
	"mime/quotedprintable"
	"net"
	"net/mail"
	"net/smtp"
	"net/textproto"
	"regexp"
	"strconv"
	"strings"
	"time"
)

const (
	sendTimeout     = 10 * time.Second
	implicitTLSPort = 465
)

type Config struct {
	Host     string
	Port     int
	Username string
	Password string
	From     mail.Address
}

type Message struct {
	To      string
	Subject string
	Text    string
	HTML    string
}

type Sender struct {
	cfg    Config
	logger *slog.Logger
}

// NewSender answers a sender that, without a host in cfg, writes each message to logger instead of sending it.
func NewSender(cfg Config, logger *slog.Logger) *Sender {
	return &Sender{cfg: cfg, logger: logger}
}

// Send blocks until the server took the message, for at most ten seconds.
func (s *Sender) Send(ctx context.Context, m Message) error {
	if s.cfg.Host == "" {
		s.logger.InfoContext(ctx, "email not sent: no SMTP server is set", "to", m.To, "subject", m.Subject, "text", m.Text)
		return nil
	}

	data, err := s.encode(m, time.Now())
	if err != nil {
		return err
	}

	ctx, cancel := context.WithTimeout(ctx, sendTimeout)
	defer cancel()

	addr := net.JoinHostPort(s.cfg.Host, strconv.Itoa(s.cfg.Port))
	conn, err := (&net.Dialer{}).DialContext(ctx, "tcp", addr)
	if err != nil {
		return fmt.Errorf("connect to the SMTP server: %w", err)
	}

	stopWatching := context.AfterFunc(ctx, func() { _ = conn.SetDeadline(time.Now()) })
	defer stopWatching()

	client, err := s.greet(conn)
	if err != nil {
		return errors.Join(err, conn.Close())
	}

	err = s.transmit(client, m.To, data)
	if err != nil {
		return withoutRecipient(errors.Join(err, client.Close()), m.To)
	}

	quitErr := client.Quit()
	if quitErr != nil {
		s.logger.WarnContext(ctx, "end the SMTP session after a sent email", "error", errors.Join(quitErr, client.Close()))
	}

	return nil
}

type refusalError struct{ text string }

func (e refusalError) Error() string { return e.text }

// withoutRecipient hides the address a server often repeats in its refusal, since the error goes to the log.
func withoutRecipient(err error, to string) error {
	anyCase := regexp.MustCompile("(?i)" + regexp.QuoteMeta(to))
	return refusalError{text: anyCase.ReplaceAllLiteralString(err.Error(), "[recipient]")}
}

func (s *Sender) greet(conn net.Conn) (*smtp.Client, error) {
	if s.cfg.Port == implicitTLSPort {
		conn = tls.Client(conn, s.tlsConfig())
	}

	client, err := smtp.NewClient(conn, s.cfg.Host)
	if err != nil {
		return nil, fmt.Errorf("greet the SMTP server: %w", err)
	}

	return client, nil
}

func (s *Sender) tlsConfig() *tls.Config {
	return &tls.Config{ServerName: s.cfg.Host, MinVersion: tls.VersionTLS12}
}

func (s *Sender) transmit(client *smtp.Client, to string, data []byte) error {
	if offered, _ := client.Extension("STARTTLS"); offered {
		err := client.StartTLS(s.tlsConfig())
		if err != nil {
			return fmt.Errorf("start TLS with the SMTP server: %w", err)
		}
	}

	if s.cfg.Username != "" {
		err := client.Auth(smtp.PlainAuth("", s.cfg.Username, s.cfg.Password, s.cfg.Host))
		if err != nil {
			return fmt.Errorf("log in to the SMTP server: %w", err)
		}
	}

	err := client.Mail(s.cfg.From.Address)
	if err != nil {
		return fmt.Errorf("name the sender: %w", err)
	}

	err = client.Rcpt(to)
	if err != nil {
		return fmt.Errorf("name the recipient: %w", err)
	}

	w, err := client.Data()
	if err != nil {
		return fmt.Errorf("start the message: %w", err)
	}

	_, err = w.Write(data)
	if err != nil {
		return fmt.Errorf("write the message: %w", err)
	}

	err = w.Close()
	if err != nil {
		return fmt.Errorf("finish the message: %w", err)
	}

	return nil
}

func (s *Sender) encode(m Message, now time.Time) ([]byte, error) {
	_, domain, _ := strings.Cut(s.cfg.From.Address, "@")
	var encoded bytes.Buffer
	parts := multipart.NewWriter(&encoded)
	headers := [...][2]string{
		{"From", s.cfg.From.String()},
		{"To", (&mail.Address{Address: m.To}).String()},
		{"Subject", mime.QEncoding.Encode("utf-8", m.Subject)},
		{"Date", now.Format(time.RFC1123Z)},
		{"Message-ID", "<" + rand.Text() + "@" + domain + ">"},
		{"Auto-Submitted", "auto-generated"},
		{"MIME-Version", "1.0"},
		{"Content-Type", "multipart/alternative; boundary=" + parts.Boundary()},
	}

	for _, header := range headers {
		fmt.Fprintf(&encoded, "%s: %s\r\n", header[0], header[1])
	}

	encoded.WriteString("\r\n")
	err := errors.Join(writePart(parts, "text/plain", m.Text), writePart(parts, "text/html", m.HTML), parts.Close())
	if err != nil {
		return nil, fmt.Errorf("encode the message: %w", err)
	}

	return encoded.Bytes(), nil
}

func writePart(parts *multipart.Writer, contentType, content string) error {
	part, err := parts.CreatePart(textproto.MIMEHeader{
		"Content-Type":              {contentType + "; charset=utf-8"},
		"Content-Transfer-Encoding": {"quoted-printable"},
	})
	if err != nil {
		return err
	}

	body := quotedprintable.NewWriter(part)
	_, err = body.Write([]byte(content))
	return errors.Join(err, body.Close())
}
