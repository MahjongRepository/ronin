package web

import (
	"bytes"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestBrowserError_WhenAnotherSiteOrAFloodReports_ShouldKeepTheLogSmall(t *testing.T) {
	const own = "https://ronin.test"
	var logged bytes.Buffer
	s := &Site{
		cfg:                   Config{PublicOrigin: own},
		logger:                slog.New(slog.NewJSONHandler(&logged, nil)),
		browserErrors:         NewKeyedRateLimiter(browserErrorsPerSecond, browserErrorsBurst),
		browserErrorsByClient: NewKeyedRateLimiter(browserErrorsPerClientPerSecond, browserErrorsPerClientBurst),
	}
	report := func(origin string) int {
		r := httptest.NewRequestWithContext(t.Context(), http.MethodPost, "/api/lobby/browser-errors",
			strings.NewReader(`{"app":"game","code":"game_failed","page":"/play/g1","error":"boom","stack":"at x"}`))
		r.Header.Set("Origin", origin)
		w := httptest.NewRecorder()
		s.browserError(w, r)
		return w.Code
	}

	if got := report("https://evil.test"); got != http.StatusForbidden || logged.Len() > 0 {
		t.Errorf("a foreign page's report = %d, logged %q, want 403 and nothing logged", got, logged.String())
	}
	if got := report(own); got != http.StatusNoContent || !strings.Contains(logged.String(), `"code":"game_failed"`) {
		t.Errorf("a report = %d, logged %q, want 204 and its code logged", got, logged.String())
	}

	for range 3 * browserErrorsPerClientBurst {
		report(own)
	}
	if got := strings.Count(logged.String(), "\n"); got != browserErrorsPerClientBurst {
		t.Errorf("one client's flood wrote %d lines, want %d", got, browserErrorsPerClientBurst)
	}
}
