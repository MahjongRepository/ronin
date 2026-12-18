package web

import (
	"cmp"
	"embed"
	"encoding/json"
	"fmt"
	"maps"
	"math"
	"net/http"
	"regexp"
	"slices"
	"strconv"
	"strings"
)

const (
	localeEN      = "en"
	localeJA      = "ja"
	localeRU      = "ru"
	defaultLocale = localeEN

	langCookie = "lang"
)

var locales = [...]string{localeEN, localeJA, localeRU}

func isLocale(value string) bool {
	return slices.Contains(locales[:], value)
}

func requestLocale(r *http.Request) (locale string, fromCookie bool) {
	if cookie, err := r.Cookie(langCookie); err == nil && isLocale(cookie.Value) {
		return cookie.Value, true
	}

	return preferredLocale(r.Header.Get("Accept-Language")), false
}

func preferredLocale(acceptLanguage string) string {
	type ranked struct {
		quality  float64
		position int
		locale   string
	}

	var candidates []ranked
	for position, entry := range strings.Split(acceptLanguage, ",") {
		tag, params, _ := strings.Cut(entry, ";")
		primary, _, _ := strings.Cut(strings.TrimSpace(tag), "-")
		locale := strings.ToLower(primary)
		quality, ok := qualityOf(params)
		if !isLocale(locale) || !ok || quality <= 0 {
			continue
		}

		candidates = append(candidates, ranked{quality: quality, position: position, locale: locale})
	}

	if len(candidates) == 0 {
		return defaultLocale
	}

	return slices.MinFunc(candidates, func(a, b ranked) int {
		return cmp.Or(cmp.Compare(b.quality, a.quality), cmp.Compare(a.position, b.position))
	}).locale
}

func qualityOf(params string) (float64, bool) {
	if params == "" {
		return 1, true
	}

	for param := range strings.SplitSeq(params, ";") {
		name, value, _ := strings.Cut(strings.TrimSpace(param), "=")
		if strings.ToLower(strings.TrimSpace(name)) != "q" {
			continue
		}

		quality, err := strconv.ParseFloat(strings.TrimSpace(value), 64)
		if err != nil || math.IsNaN(quality) || quality < 0 || quality > 1 {
			return 0, false
		}

		return quality, true
	}

	return 1, true
}

const (
	keyGamePageLoading = "game_page.loading"
	keyTitleDefault    = "page.title.default"
	keyTitleWithPage   = "page.title.with_page"
)

var keysTheLobbyUses = [...]string{keyGamePageLoading, keyTitleDefault, keyTitleWithPage}

//go:embed locales/*.json
var localeFiles embed.FS

var placeholder = regexp.MustCompile(`\{([a-z][a-z0-9_]*)\}`)

type catalogs map[string]map[string]string

func loadCatalogs() (catalogs, error) {
	loaded := catalogs{}
	for _, locale := range locales {
		data, err := localeFiles.ReadFile("locales/" + locale + ".json")
		if err != nil {
			return nil, fmt.Errorf("catalog %s: %w", locale, err)
		}

		var catalog map[string]string
		err = json.Unmarshal(data, &catalog)
		if err != nil {
			return nil, fmt.Errorf("catalog %s: %w", locale, err)
		}

		loaded[locale] = catalog
	}

	return loaded, loaded.check()
}

func (c catalogs) check() error {
	source := c[defaultLocale]
	for _, key := range keysTheLobbyUses {
		if _, ok := source[key]; !ok {
			return fmt.Errorf("catalog %s: missing key %s", defaultLocale, key)
		}
	}

	for _, locale := range locales {
		catalog := c[locale]
		if !slices.Equal(slices.Sorted(maps.Keys(catalog)), slices.Sorted(maps.Keys(source))) {
			return fmt.Errorf("catalog %s: keys differ from %s", locale, defaultLocale)
		}

		for key, message := range catalog {
			if !slices.Equal(placeholdersOf(message), placeholdersOf(source[key])) {
				return fmt.Errorf("catalog %s: %s: placeholders differ from %s", locale, key, defaultLocale)
			}
		}
	}

	return nil
}

func placeholdersOf(message string) []string {
	var names []string
	for _, match := range placeholder.FindAllStringSubmatch(message, -1) {
		names = append(names, match[1])
	}

	slices.Sort(names)
	return slices.Compact(names)
}

func (c catalogs) translate(locale, key string, params ...string) string {
	message := c[locale][key]
	for i := 0; i+1 < len(params); i += 2 {
		message = strings.ReplaceAll(message, "{"+params[i]+"}", params[i+1])
	}

	return message
}
