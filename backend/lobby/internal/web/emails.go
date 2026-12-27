package web

import (
	"errors"
	"fmt"
	"net/http"
	"strings"
	"text/template"
)

const (
	confirmationEmail = "confirm"
	recoveryEmail     = "reset"
)

type emailFields struct {
	Username string
	Code     string
	Link     string
}

var errNoSubjectLine = errors.New("the first line must be the subject, followed by a blank line")

func emailFile(email, locale string) string {
	return email + "." + locale + ".txt"
}

func parseEmails() (map[string]*template.Template, error) {
	emails := map[string]*template.Template{}
	for _, email := range [...]string{confirmationEmail, recoveryEmail} {
		for _, locale := range locales {
			file := emailFile(email, locale)
			parsed, err := template.ParseFS(templateFiles, "templates/email/"+file)
			if err != nil {
				return nil, fmt.Errorf("parse %s: %w", file, err)
			}

			_, _, err = wordEmail(parsed, emailFields{})
			if err != nil {
				return nil, fmt.Errorf("check %s: %w", file, err)
			}

			emails[file] = parsed
		}
	}

	return emails, nil
}

func wordEmail(email *template.Template, fields emailFields) (subject, text string, err error) {
	var worded strings.Builder
	err = email.Execute(&worded, fields)
	if err != nil {
		return "", "", fmt.Errorf("word an email: %w", err)
	}

	subject, text, found := strings.Cut(worded.String(), "\n\n")
	if !found || strings.Contains(subject, "\n") {
		return "", "", errNoSubjectLine
	}

	return subject, text, nil
}

// RequestLocale answers the language the request's page is shown in.
func RequestLocale(r *http.Request) string {
	locale, _ := requestLocale(r)
	return locale
}

// ConfirmationEmail words the email that carries an address's confirmation code to the account username.
func (s *Site) ConfirmationEmail(locale, username, code string) (subject, text string, err error) {
	return wordEmail(s.emails[emailFile(confirmationEmail, locale)], emailFields{Username: username, Code: code})
}

// RecoveryEmail words the email that carries the link to a new password for the account username.
func (s *Site) RecoveryEmail(locale, username, link string) (subject, text string, err error) {
	return wordEmail(s.emails[emailFile(recoveryEmail, locale)], emailFields{Username: username, Link: link})
}
