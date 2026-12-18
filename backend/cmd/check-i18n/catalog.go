package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"maps"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"unicode/utf8"
)

const (
	sourceLocale = "en"
	pluralParam  = "count"
)

var pluralCategories = map[string][]string{
	"en": {"one", "other"},
	"ja": {"other"},
	"ru": {"few", "many", "one", "other"},
}

var (
	locales     = slices.Sorted(maps.Keys(pluralCategories))
	placeholder = regexp.MustCompile(`\{([a-z][a-z0-9_]*)\}`)
	htmlTag     = regexp.MustCompile(`<[A-Za-z/]`)
	keyShape    = regexp.MustCompile("^" + keyPattern + "$")
)

type problem struct {
	path    string
	key     string
	message string
}

func (p problem) format(root string) string {
	path, err := filepath.Rel(root, p.path)
	if err != nil {
		path = p.path
	}

	return path + ": " + p.key + ": " + p.message
}

type catalogValue struct {
	text  string
	forms map[string]string
}

func (v catalogValue) isPlural() bool {
	return v.forms != nil
}

func (v catalogValue) texts() []string {
	if v.isPlural() {
		return slices.Sorted(maps.Values(v.forms))
	}

	return []string{v.text}
}

func (v catalogValue) equal(other catalogValue) bool {
	return v.isPlural() == other.isPlural() && v.text == other.text && maps.Equal(v.forms, other.forms)
}

func (v catalogValue) placeholders() []string {
	var names []string
	for _, text := range v.texts() {
		for _, match := range placeholder.FindAllStringSubmatch(text, -1) {
			names = append(names, match[1])
		}
	}

	slices.Sort(names)
	return slices.Compact(names)
}

type catalog struct {
	path   string
	values map[string]catalogValue
}

type member struct {
	key   string
	value any
}

var errExtraData = errors.New("extra data after the JSON value")

func loadCatalog(path string) (*catalog, []problem) {
	data, err := os.ReadFile(path)
	if errors.Is(err, fs.ErrNotExist) {
		return nil, []problem{{path, "-", "catalog file is missing"}}
	}

	if err != nil {
		return nil, []problem{{path, "-", fmt.Sprintf("cannot read: %v", err)}}
	}

	if !utf8.Valid(data) {
		return nil, []problem{{path, "-", "not valid UTF-8"}}
	}

	decoded, err := decodeDocument(data)
	if err != nil {
		return nil, []problem{{path, "-", fmt.Sprintf("not valid JSON: %v", err)}}
	}

	members, isObject := decoded.([]member)
	if !isObject {
		return nil, []problem{{path, "-", "a catalog must be one JSON object"}}
	}

	var problems []problem
	for i := 1; i < len(members); i++ {
		if members[i].key < members[i-1].key {
			problems = append(problems, problem{path, members[i].key, "keys are not sorted"})
			break
		}
	}

	loaded := &catalog{path: path, values: map[string]catalogValue{}}
	for _, m := range members {
		if !keyShape.MatchString(m.key) {
			problems = append(problems, problem{path, m.key, "key must be dotted lower-case words"})
		}

		value, ok := catalogValueOf(m.value)
		if !ok {
			problems = append(problems, problem{path, m.key, "value must be a string or a plural object of strings"})
			continue
		}

		loaded.values[m.key] = value
	}

	return loaded, problems
}

func catalogValueOf(decoded any) (catalogValue, bool) {
	if text, ok := decoded.(string); ok {
		return catalogValue{text: text}, true
	}

	members, ok := decoded.([]member)
	if !ok {
		return catalogValue{}, false
	}

	forms := make(map[string]string, len(members))
	for _, m := range members {
		text, isText := m.value.(string)
		if !isText {
			return catalogValue{}, false
		}

		forms[m.key] = text
	}

	return catalogValue{forms: forms}, true
}

func decodeDocument(data []byte) (any, error) {
	dec := json.NewDecoder(bytes.NewReader(data))
	dec.UseNumber()
	value, err := decodeValue(dec)
	if err != nil {
		return nil, err
	}

	_, err = dec.Token()
	if !errors.Is(err, io.EOF) {
		return nil, errExtraData
	}

	return value, nil
}

func decodeValue(dec *json.Decoder) (any, error) {
	token, err := dec.Token()
	if err != nil {
		return nil, err
	}

	switch token {
	case json.Delim('{'):
		return decodeObject(dec)
	case json.Delim('['):
		return decodeArray(dec)
	default:
		return token, nil
	}
}

func decodeObject(dec *json.Decoder) ([]member, error) {
	var members []member
	seen := map[string]int{}
	for dec.More() {
		token, err := dec.Token()
		if err != nil {
			return nil, err
		}

		key, _ := token.(string)
		value, err := decodeValue(dec)
		if err != nil {
			return nil, err
		}

		members = append(members, member{key, value})
		seen[key]++
	}

	_, err := dec.Token()
	if err != nil {
		return nil, err
	}

	var duplicates []string
	for key, count := range seen {
		if count > 1 {
			duplicates = append(duplicates, key)
		}
	}

	if len(duplicates) > 0 {
		slices.Sort(duplicates)
		return nil, fmt.Errorf("duplicate keys %q", duplicates)
	}

	return members, nil
}

func decodeArray(dec *json.Decoder) ([]any, error) {
	var items []any
	for dec.More() {
		item, err := decodeValue(dec)
		if err != nil {
			return nil, err
		}

		items = append(items, item)
	}

	_, err := dec.Token()
	return items, err
}

func checkValue(path, key string, value catalogValue) []problem {
	var problems []problem
	for _, text := range value.texts() {
		if strings.TrimSpace(text) == "" {
			problems = append(problems, problem{path, key, "empty or whitespace-only value"})
		}

		if htmlTag.MatchString(text) {
			problems = append(problems, problem{path, key, "HTML in a value"})
		}

		if strings.ContainsAny(placeholder.ReplaceAllString(text, ""), "{}") {
			problems = append(problems, problem{path, key, "brace outside a {name} placeholder"})
		}
	}

	return problems
}

func checkPlural(path, locale, key string, value, enValue catalogValue) []problem {
	if value.isPlural() != enValue.isPlural() {
		return []problem{{path, key, "plural in one locale and not in another"}}
	}

	if !value.isPlural() {
		return nil
	}

	var problems []problem
	categories := slices.Sorted(maps.Keys(value.forms))
	if expected := pluralCategories[locale]; !slices.Equal(categories, expected) {
		problems = append(problems, problem{
			path, key,
			fmt.Sprintf("plural categories %q must be exactly %q", categories, expected),
		})
	}

	if locale == sourceLocale && !slices.Contains(value.placeholders(), pluralParam) {
		problems = append(problems, problem{path, key, "plural value without {count}"})
	}

	return problems
}

func checkCatalogs(a app, catalogs map[string]*catalog) []problem {
	en := catalogs[sourceLocale]
	var problems []problem
	for _, key := range slices.Sorted(maps.Keys(en.values)) {
		problems = append(problems, checkValue(en.path, key, en.values[key])...)
		problems = append(problems, checkPlural(en.path, sourceLocale, key, en.values[key], en.values[key])...)
	}

	for _, locale := range locales {
		translated, ok := catalogs[locale]
		if locale == sourceLocale || !ok {
			continue
		}

		problems = append(problems, compareWithSource(a, locale, translated, en)...)
	}

	return problems
}

func compareWithSource(a app, locale string, translated, en *catalog) []problem {
	var problems []problem
	for _, key := range slices.Sorted(maps.Keys(en.values)) {
		if _, ok := translated.values[key]; !ok {
			problems = append(problems, problem{translated.path, key, "missing (present in en)"})
		}
	}

	for _, key := range slices.Sorted(maps.Keys(translated.values)) {
		if _, ok := en.values[key]; !ok {
			problems = append(problems, problem{translated.path, key, "extra (absent from en)"})
		}
	}

	for _, key := range slices.Sorted(maps.Keys(translated.values)) {
		enValue, ok := en.values[key]
		if !ok {
			continue
		}

		value := translated.values[key]
		problems = append(problems, checkValue(translated.path, key, value)...)
		problems = append(problems, checkPlural(translated.path, locale, key, value, enValue)...)
		if names, enNames := value.placeholders(), enValue.placeholders(); !slices.Equal(names, enNames) {
			problems = append(problems, problem{
				translated.path, key,
				fmt.Sprintf("placeholders %q differ from en's %q", names, enNames),
			})
		}

		if value.equal(enValue) && !slices.Contains(a.identicalKeys, key) {
			problems = append(problems, problem{
				translated.path, key,
				"identical to en (not in the identical-value allowlist)",
			})
		}
	}

	return problems
}

func checkApp(root string, a app) []problem {
	var problems []problem
	catalogs := map[string]*catalog{}
	for _, locale := range locales {
		loaded, loadProblems := loadCatalog(filepath.Join(root, a.catalogDir, locale+".json"))
		problems = append(problems, loadProblems...)
		if loaded != nil {
			catalogs[locale] = loaded
		}
	}

	en, ok := catalogs[sourceLocale]
	if !ok {
		return problems
	}

	problems = append(problems, checkCatalogs(a, catalogs)...)
	return append(problems, checkUsage(root, a, en)...)
}
