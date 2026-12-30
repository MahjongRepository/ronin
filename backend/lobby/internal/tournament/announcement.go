package tournament

import (
	"bytes"
	"database/sql"
	"database/sql/driver"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"unicode/utf8"
)

const (
	descriptionMaxLength = 1000
	latestStart          = 4133980800
)

var errStoredDescription = errors.New("a stored description is not text")

// startTime is when a tournament starts, in epoch seconds; null until its owner sets one.
type startTime struct{ sql.Null[float64] }

func (s startTime) MarshalJSON() ([]byte, error) {
	if !s.Valid {
		return []byte("null"), nil
	}

	return json.Marshal(s.V)
}

func (s *startTime) UnmarshalJSON(data []byte) error {
	*s = startTime{}
	if bytes.Equal(data, []byte("null")) {
		return nil
	}

	s.Valid = true
	return json.Unmarshal(data, &s.V)
}

func (s startTime) isPossible() bool {
	return !s.Valid || (s.V > 0 && s.V < latestStart)
}

// startChange tells a start taken away (null) from one the request does not name.
type startChange struct {
	startTime

	isGiven bool
}

func (c *startChange) UnmarshalJSON(data []byte) error {
	c.isGiven = true
	return c.startTime.UnmarshalJSON(data)
}

type description struct {
	EN string `json:"en"`
	JA string `json:"ja"`
	RU string `json:"ru"`
}

func (d description) Value() (driver.Value, error) {
	encoded, err := json.Marshal(d)
	return string(encoded), err
}

func (d *description) Scan(stored any) error {
	*d = description{}
	if stored == nil {
		return nil
	}

	text, ok := stored.(string)
	if !ok {
		return fmt.Errorf("%w: a %T", errStoredDescription, stored)
	}

	return json.Unmarshal([]byte(text), d)
}

type descriptionChange struct {
	EN *string `json:"en"`
	JA *string `json:"ja"`
	RU *string `json:"ru"`
}

func (c descriptionChange) isApplicable() bool {
	for _, text := range [...]*string{c.EN, c.JA, c.RU} {
		if text != nil && utf8.RuneCountInString(strings.TrimSpace(*text)) > descriptionMaxLength {
			return false
		}
	}

	return c != descriptionChange{}
}

func (c descriptionChange) mergedOnto(d description) description {
	for _, field := range [...]struct {
		given *string
		saved *string
	}{{c.EN, &d.EN}, {c.JA, &d.JA}, {c.RU, &d.RU}} {
		if field.given != nil {
			*field.saved = strings.TrimSpace(*field.given)
		}
	}

	return d
}
