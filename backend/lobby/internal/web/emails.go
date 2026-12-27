package web

import (
	"fmt"
	"html"
	"html/template"
	"net/http"
	"regexp"
	"strings"

	"github.com/MahjongRepository/ronin/backend/lobby/internal/mail"
)

const (
	confirmationEmail = "confirm"
	recoveryEmail     = "reset"
	emailChangedEmail = "changed"
)

// AccountLink is a link that works for one account.
type AccountLink struct {
	Username string
	Link     string
}

type emailFields struct {
	Locale   string
	Username string
	Link     string
	Accounts []AccountLink
}

func emailFile(email, locale string) string {
	return email + "." + locale + ".html"
}

func parseEmails() (map[string]*template.Template, error) {
	emails := map[string]*template.Template{}
	for _, email := range [...]string{confirmationEmail, recoveryEmail, emailChangedEmail} {
		for _, locale := range locales {
			file := emailFile(email, locale)
			parsed, err := template.ParseFS(templateFiles, "templates/email/layout.html", "templates/email/"+file)
			if err != nil {
				return nil, fmt.Errorf("parse %s: %w", file, err)
			}

			_, err = wordEmail(parsed, emailFields{Locale: locale, Accounts: []AccountLink{{}}})
			if err != nil {
				return nil, fmt.Errorf("check %s: %w", file, err)
			}

			emails[file] = parsed
		}
	}

	return emails, nil
}

func wordEmail(email *template.Template, fields emailFields) (mail.Message, error) {
	var subject, page strings.Builder
	err := email.ExecuteTemplate(&subject, "subject", fields)
	if err != nil {
		return mail.Message{}, fmt.Errorf("word an email's subject: %w", err)
	}

	err = email.Execute(&page, fields)
	if err != nil {
		return mail.Message{}, fmt.Errorf("word an email: %w", err)
	}

	return mail.Message{Subject: html.UnescapeString(subject.String()), HTML: page.String(), Text: plainText(page.String())}, nil
}

var (
	emailLink     = regexp.MustCompile(`<a href="([^"]*)"[^>]*>([^<]*)</a>`)
	emailTag      = regexp.MustCompile(`<[^>]*>`)
	emailLineGaps = regexp.MustCompile(`\n+`)
)

// plainText is the copy of an email for a client that shows no HTML, its links written out.
func plainText(page string) string {
	_, body, _ := strings.Cut(page, "<body")
	text := emailLink.ReplaceAllString("<body"+body, "$2: $1")
	text = emailTag.ReplaceAllString(text, "")
	return emailLineGaps.ReplaceAllString(strings.TrimSpace(html.UnescapeString(text)), "\n\n") + "\n"
}

// RequestLocale answers the language the request's page is shown in.
func RequestLocale(r *http.Request) string {
	locale, _ := requestLocale(r)
	return locale
}

// ConfirmationEmail words the email, still without a recipient, that carries the link confirming an address.
func (s *Site) ConfirmationEmail(locale, username, link string) (mail.Message, error) {
	return wordEmail(s.emails[emailFile(confirmationEmail, locale)],
		emailFields{Locale: locale, Username: username, Link: link})
}

// RecoveryEmail words the email, still without a recipient, that carries a link to a new password for each account.
func (s *Site) RecoveryEmail(locale string, accounts []AccountLink) (mail.Message, error) {
	return wordEmail(s.emails[emailFile(recoveryEmail, locale)], emailFields{Locale: locale, Accounts: accounts})
}

// EmailChangedEmail words the email, still without a recipient, that tells an address it no longer recovers an
// account.
func (s *Site) EmailChangedEmail(locale, username, link string) (mail.Message, error) {
	return wordEmail(s.emails[emailFile(emailChangedEmail, locale)], emailFields{Locale: locale, Username: username, Link: link})
}
