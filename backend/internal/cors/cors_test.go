package cors

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestNew_WhenAPreflightAsksForAKeyHeader_ShouldAllowItOnlyWhereTheServerNamesIt(t *testing.T) {
	const origin = "https://pages.test"
	for name, tc := range map[string]struct {
		extraHeaders []string
		want         int
	}{
		"server that takes keys": {extraHeaders: []string{"X-API-Key"}, want: http.StatusOK},
		"server that takes none": {extraHeaders: nil, want: http.StatusBadRequest},
	} {
		t.Run(name, func(t *testing.T) {
			r := httptest.NewRequestWithContext(t.Context(), http.MethodOptions, "/games", nil)
			r.Header.Set("Origin", origin)
			r.Header.Set("Access-Control-Request-Method", http.MethodPost)
			r.Header.Set("Access-Control-Request-Headers", "content-type, x-api-key")
			w := httptest.NewRecorder()

			New([]string{origin}, tc.extraHeaders, http.NotFoundHandler()).ServeHTTP(w, r)

			if w.Code != tc.want || w.Header().Get("Access-Control-Allow-Origin") != origin {
				t.Errorf("preflight = %d %v, want %d for the allowed origin", w.Code, w.Header(), tc.want)
			}
		})
	}
}
