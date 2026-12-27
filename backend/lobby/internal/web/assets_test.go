package web_test

import (
	"log/slog"
	"mime"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"regexp"
	"testing"

	"github.com/google/go-cmp/cmp"

	"github.com/MahjongRepository/ronin/backend/lobby/internal/web"
)

func TestHashedAsset_WhenMissing_ShouldNotBeCachedForReleaseThatBringsItBack(t *testing.T) {
	t.Parallel()
	assets, client := t.TempDir(), t.TempDir()
	for _, path := range []string{
		filepath.Join(assets, "assets", "lobby-a1.js"),
		filepath.Join(assets, "THIRD_PARTY_NOTICES.txt"),
		filepath.Join(client, "assets", "index-b2.js"),
	} {
		writeFile(t, path)
	}

	site, err := web.New(web.Config{AssetsDir: assets, GameClientV2Dir: client}, slog.New(slog.DiscardHandler))
	if err != nil {
		t.Fatal(err)
	}

	mux := http.NewServeMux()
	if err := site.Register(mux.Handle); err != nil {
		t.Fatal(err)
	}

	type answer struct {
		Status       int
		CacheControl string
	}
	const immutable = "public, max-age=31536000, immutable"
	want := map[string]answer{
		"/lobby-assets/assets/lobby-a1.js":      {http.StatusOK, immutable},
		"/lobby-assets/assets/lobby-old.js":     {http.StatusNotFound, ""},
		"/lobby-assets/THIRD_PARTY_NOTICES.txt": {http.StatusOK, ""},
		"/game-assets/v2/assets/index-b2.js":    {http.StatusOK, immutable},
		"/game-assets/v2/assets/index-old.js":   {http.StatusNotFound, ""},
	}
	got := map[string]answer{}
	for path := range want {
		recorder := httptest.NewRecorder()
		mux.ServeHTTP(recorder, httptest.NewRequestWithContext(t.Context(), http.MethodGet, path, nil))
		got[path] = answer{recorder.Code, recorder.Header().Get("Cache-Control")}
	}

	if diff := cmp.Diff(want, got); diff != "" {
		t.Errorf("answers (-want +got):\n%s", diff)
	}
}

func TestHashedAsset_WhenBuiltWithBrotliCopy_ShouldMatchWhatBrowserAccepts(t *testing.T) {
	t.Parallel()
	assets := t.TempDir()
	for name, content := range map[string]string{
		"assets/app-a1.js":     "plain script",
		"assets/app-a1.js.br":  "brotli script",
		"assets/icon-b2.png":   "picture",
		"assets/gone-c3.js.br": "copy without its file",
	} {
		writeContent(t, filepath.Join(assets, name), content)
	}

	site, err := web.New(web.Config{AssetsDir: assets}, slog.New(slog.DiscardHandler))
	if err != nil {
		t.Fatal(err)
	}

	mux := http.NewServeMux()
	if err := site.Register(mux.Handle); err != nil {
		t.Fatal(err)
	}

	type answer struct {
		Status                          int
		Body, Encoding, ContentType, By string
	}
	script := mime.TypeByExtension(".js")
	brotli := answer{http.StatusOK, "brotli script", "br", script, "Accept-Encoding"}
	plain := answer{http.StatusOK, "plain script", "", script, "Accept-Encoding"}
	for name, tc := range map[string]struct {
		file   string
		header http.Header
		want   answer
	}{
		"browser":              {"app-a1.js", http.Header{"Accept-Encoding": {"gzip, deflate, br, zstd"}}, brotli},
		"range of the copy":    {"app-a1.js", http.Header{"Accept-Encoding": {"br"}, "Range": {"bytes=0-3"}}, brotli},
		"no encoding":          {"app-a1.js", nil, plain},
		"gzip only":            {"app-a1.js", http.Header{"Accept-Encoding": {"gzip"}}, plain},
		"brotli refused":       {"app-a1.js", http.Header{"Accept-Encoding": {"gzip, br;q=0"}}, plain},
		"file without a copy":  {"icon-b2.png", http.Header{"Accept-Encoding": {"br"}}, answer{200, "picture", "", "image/png", ""}},
		"copy without its own": {"gone-c3.js", http.Header{"Accept-Encoding": {"br"}}, answer{Status: http.StatusNotFound}},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			request := httptest.NewRequestWithContext(t.Context(), http.MethodGet, "/lobby-assets/assets/"+tc.file, nil)
			request.Header = tc.header
			recorder := httptest.NewRecorder()
			mux.ServeHTTP(recorder, request)

			header := recorder.Header()
			got := answer{Status: recorder.Code}
			if recorder.Code == http.StatusOK {
				got = answer{
					recorder.Code, recorder.Body.String(), header.Get("Content-Encoding"), header.Get("Content-Type"), header.Get("Vary"),
				}
			}

			if diff := cmp.Diff(tc.want, got); diff != "" {
				t.Errorf("answer (-want +got):\n%s", diff)
			}
		})
	}
}

func writeFile(t *testing.T, path string) {
	t.Helper()
	writeContent(t, path, "content")
}

func writeContent(t *testing.T, path, content string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}

	if err := os.WriteFile(path, []byte(content), 0o600); err != nil {
		t.Fatal(err)
	}
}

func TestLobbyPage_WhenLanguageIsChosen_ShouldPreloadOnlyThatLanguagesTexts(t *testing.T) {
	t.Parallel()
	assets := t.TempDir()
	writeContent(t, filepath.Join(assets, ".vite", "manifest.json"), `{
		"src/index.ts": {"file": "assets/lobby-a1.js", "css": ["assets/lobby-a1.css"]},
		"src/i18n/locales/en.json": {"file": "assets/en-b2.json"},
		"../shared/src/locales/en.json": {"file": "assets/en-shared.json"},
		"src/i18n/locales/ja.json": {"file": "assets/ja-c3.json"},
		"../shared/src/locales/ja.json": {"file": "assets/ja-shared.json"},
		"src/i18n/locales/ru.json": {"file": "assets/ru-d4.json"},
		"../shared/src/locales/ru.json": {"file": "assets/ru-shared.json"}
	}`)

	site, err := web.New(web.Config{AssetsDir: assets}, slog.New(slog.DiscardHandler))
	if err != nil {
		t.Fatal(err)
	}

	preloads := regexp.MustCompile(`<link rel="preload" href="([^"]+)" as="fetch">`)
	for lang, want := range map[string][]string{
		"en": {"/lobby-assets/assets/en-b2.json", "/lobby-assets/assets/en-shared.json"},
		"ja": {"/lobby-assets/assets/ja-c3.json", "/lobby-assets/assets/ja-shared.json"},
		"ru": {"/lobby-assets/assets/ru-d4.json", "/lobby-assets/assets/ru-shared.json"},
	} {
		request := httptest.NewRequestWithContext(t.Context(), http.MethodGet, "/", nil)
		request.AddCookie(&http.Cookie{Name: "lang", Value: lang})
		recorder := httptest.NewRecorder()
		site.RenderShell(recorder, request, "")

		var got []string
		for _, match := range preloads.FindAllStringSubmatch(recorder.Body.String(), -1) {
			got = append(got, match[1])
		}

		if diff := cmp.Diff(want, got); diff != "" {
			t.Errorf("%s page preloads (-want +got):\n%s", lang, diff)
		}
	}
}
