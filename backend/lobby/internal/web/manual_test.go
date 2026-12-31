package web_test

import (
	"log/slog"
	"net/http"
	"net/http/httptest"
	"regexp"
	"strings"
	"testing"

	"github.com/MahjongRepository/ronin/backend/lobby/internal/web"
)

var (
	manualLink    = regexp.MustCompile(`href="((?:/man[^"#]*)?)#?([^"]*)"`)
	openManualTab = regexp.MustCompile(`href="(/man[^"]*)" aria-current="page"`)
)

func TestManual_ShouldOpenEachTabByItsAddressAndLeadOnlyToExistingSections(t *testing.T) {
	t.Parallel()
	site, err := web.New(web.Config{}, slog.New(slog.DiscardHandler))
	if err != nil {
		t.Fatal(err)
	}

	mux := http.NewServeMux()
	if err := site.Register(mux.Handle); err != nil {
		t.Fatal(err)
	}

	for _, locale := range []string{"en", "ja", "ru"} {
		pages := map[string]string{}
		for _, address := range []string{"/man", "/man/rating", "/man/tournaments", "/man/wall"} {
			request := httptest.NewRequestWithContext(t.Context(), http.MethodGet, address, nil)
			request.AddCookie(&http.Cookie{Name: "lang", Value: locale})
			recorder := httptest.NewRecorder()
			mux.ServeHTTP(recorder, request)
			if recorder.Code != http.StatusOK {
				t.Fatalf("%s in %s answered %d", address, locale, recorder.Code)
			}

			pages[address] = recorder.Body.String()
		}

		for address, page := range pages {
			current := openManualTab.FindAllStringSubmatch(page, -1)
			if len(current) != 1 || current[0][1] != address {
				t.Errorf("%s in %s marks the open tabs %q", address, locale, current)
			}

			for _, link := range manualLink.FindAllStringSubmatch(page, -1) {
				target, section := link[1], link[2]
				if target == "" {
					if !strings.HasPrefix(link[0], `href="#`) {
						continue
					}

					target = address
				}

				shown, served := pages[target]
				if !served || section != "" && !strings.Contains(shown, ` id="`+section+`"`) {
					t.Errorf("%s in %s leads nowhere: %s", address, locale, link[0])
				}
			}
		}

		for _, section := range []string{"wall-check", "fair-play"} {
			if !strings.Contains(pages["/man"], ` id="`+section+`"`) {
				t.Errorf("an old link to /man#%s finds nothing in %s", section, locale)
			}
		}
	}
}
