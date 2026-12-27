package web

import (
	"errors"
	"fmt"
	"net/http"
	"strings"
	"text/template"
)

var errNoSubjectLine = errors.New("the first line must be the subject, followed by a blank line")

func parseConfirmationEmails() (map[string]*template.Template, error) {
	emails := map[string]*template.Template{}
	for _, locale := range locales {
		name := "templates/email/confirm." + locale + ".txt"
		email, err := template.ParseFS(templateFiles, name)
		if err != nil {
			return nil, fmt.Errorf("parse %s: %w", name, err)
		}

		_, _, err = wordConfirmationEmail(email, "", "")
		if err != nil {
			return nil, fmt.Errorf("check %s: %w", name, err)
		}

		emails[locale] = email
	}

	return emails, nil
}

func wordConfirmationEmail(email *template.Template, username, code string) (subject, text string, err error) {
	var worded strings.Builder
	err = email.Execute(&worded, struct{ Username, Code string }{username, code})
	if err != nil {
		return "", "", fmt.Errorf("word the confirmation email: %w", err)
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
	return wordConfirmationEmail(s.confirmationEmails[locale], username, code)
}
