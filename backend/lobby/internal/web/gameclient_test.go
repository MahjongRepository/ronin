package web_test

import (
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/MahjongRepository/ronin/backend/lobby/internal/web"
)

func TestShell_WhenGameClientIsBuilt_ShouldNameFilesItsPageStartsWith(t *testing.T) {
	t.Parallel()
	client := t.TempDir()
	page := `<link rel="icon" href="/static/favicon.ico" />
<link rel="preload" href="/game-assets/v2/assets/tiles-a1.svg" as="fetch" crossorigin />
<script type="module" crossorigin src="/game-assets/v2/assets/index-b2.js"></script>
<link rel="stylesheet" crossorigin href="/game-assets/v2/assets/index-c3.css">`
	if err := os.WriteFile(filepath.Join(client, "index.html"), []byte(page), 0o600); err != nil {
		t.Fatal(err)
	}

	site, err := web.New(web.Config{GameClientV2Dir: client}, slog.New(slog.DiscardHandler))
	if err != nil {
		t.Fatal(err)
	}

	recorder := httptest.NewRecorder()
	site.RenderShell(recorder, httptest.NewRequestWithContext(t.Context(), http.MethodGet, "/", nil), "null")

	want := `<meta name="ronin-game-assets" content="/game-assets/v2/assets/tiles-a1.svg ` +
		`/game-assets/v2/assets/index-b2.js /game-assets/v2/assets/index-c3.css">`
	if !strings.Contains(recorder.Body.String(), want) {
		t.Errorf("the shell lacks %s", want)
	}
}
