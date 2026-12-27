package web_test

import (
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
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

func writeFile(t *testing.T, path string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}

	if err := os.WriteFile(path, []byte("content"), 0o600); err != nil {
		t.Fatal(err)
	}
}
