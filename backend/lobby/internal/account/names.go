package account

import (
	"fmt"
	"regexp"
	"strings"
	"unicode"
	"unicode/utf8"
)

const (
	usernameMinLength = 3
	usernameMaxLength = 16
	passwordMinLength = 8
	passwordMaxLength = 72

	guestNamePrefix = "Nanashi-"
	firstGuestName  = 1000
	lastGuestName   = 9999

	guestNameStem = "nanashi"
	aiNameStem    = "ai"
)

var (
	usernamePattern = regexp.MustCompile(`^[a-zA-Z0-9_]+$`)
	botNamePattern  = regexp.MustCompile(`^ai-[a-z0-9_-]+$`)
)

const (
	codeWrongCredentials = "wrong_credentials"
	codeUsernameTaken    = "username_taken"
	codeUsernameLength   = "username_length"
	codeUsernamePattern  = "username_pattern"
	codeReservedPrefix   = "username_reserved_prefix"
	codeBotNamePattern   = "bot_name_pattern"
	codePasswordLength   = "password_length"
	codePasswordBytes    = "password_bytes"
	codeEmailInvalid     = "email_invalid"
)

type authError struct {
	Code   string
	Params map[string]any
}

func (e *authError) Error() string {
	switch e.Code {
	case codeUsernameLength:
		return fmt.Sprintf("Username must be between %v and %v characters", e.Params["min"], e.Params["max"])
	case codeReservedPrefix:
		return fmt.Sprintf("Usernames starting with '%v' are reserved", e.Params["prefix"])
	case codeUsernamePattern:
		return "Username must contain only letters, numbers, and underscores"
	case codeBotNamePattern:
		return "Bot names must start with 'ai-' and contain only lowercase letters, numbers, hyphens and underscores"
	default:
		return fmt.Sprintf("%s %v", e.Code, e.Params)
	}
}

func (e *authError) field() *string {
	var field string
	switch e.Code {
	case codeUsernameTaken, codeUsernameLength, codeUsernamePattern, codeReservedPrefix:
		field = "username"
	case codePasswordLength, codePasswordBytes:
		field = "password"
	case codeEmailInvalid:
		field = "email"
	default:
		return nil
	}

	return &field
}

func newAuthError(code string, params map[string]any) *authError {
	if params == nil {
		params = map[string]any{}
	}

	return &authError{Code: code, Params: params}
}

func validateUsername(username string) error {
	if prefix := reservedPrefixOf(username); prefix != "" {
		return newAuthError(codeReservedPrefix, map[string]any{"prefix": prefix})
	}

	if err := validateNameLength(username); err != nil {
		return err
	}

	if !usernamePattern.MatchString(username) {
		return newAuthError(codeUsernamePattern, nil)
	}

	return nil
}

func validateBotName(name string) error {
	if err := validateNameLength(name); err != nil {
		return err
	}

	if !botNamePattern.MatchString(name) {
		return newAuthError(codeBotNamePattern, nil)
	}

	return nil
}

func validateNameLength(name string) error {
	length := utf8.RuneCountInString(name)
	if length < usernameMinLength || length > usernameMaxLength {
		return newAuthError(codeUsernameLength, map[string]any{"min": usernameMinLength, "max": usernameMaxLength})
	}

	return nil
}

func reservedPrefixOf(username string) string {
	runes := []rune(username)
	if len(runes) >= len(guestNameStem) {
		stem := string(runes[:len(guestNameStem)])
		if strings.ToLower(stem) == guestNameStem {
			return stem
		}
	}

	if len(runes) > len(aiNameStem) && strings.ToLower(string(runes[:len(aiNameStem)])) == aiNameStem &&
		isAISeparator(runes[len(aiNameStem)]) {
		return string(runes[:len(aiNameStem)+1])
	}

	return ""
}

func isAISeparator(r rune) bool {
	return r == '_' || r == '\u2212' || r == '\u30fc' || unicode.Is(unicode.Pd, r)
}

func validatePassword(password string) error {
	length := utf8.RuneCountInString(password)
	if length < passwordMinLength || length > passwordMaxLength {
		return newAuthError(codePasswordLength, map[string]any{"min": passwordMinLength, "max": passwordMaxLength})
	}

	if len(password) > passwordMaxLength {
		return newAuthError(codePasswordBytes, map[string]any{"max": passwordMaxLength})
	}

	return nil
}
