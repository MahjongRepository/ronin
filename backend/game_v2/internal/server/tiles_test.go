package server_test

import (
	"net/http"
	"net/url"
	"strings"
	"testing"
)

func TestTileImage_WhenTheNotationIsValid_ShouldAnswerItsSVG(t *testing.T) {
	h := newHarness(t)

	got := h.internal(http.MethodGet, "/tiles?q="+url.QueryEscape("123m_33-3=3p")+"&h=32")
	if got.status != http.StatusOK || got.header.Get("Content-Type") != "image/svg+xml" {
		t.Fatalf("GET tiles = %d %s, want 200 image/svg+xml", got.status, got.header.Get("Content-Type"))
	}

	if !strings.HasPrefix(got.text, `<svg xmlns="http://www.w3.org/2000/svg"`) || !strings.Contains(got.text, `height="48.8"`) {
		t.Errorf("GET tiles body = %.120s, want an SVG 48.8 pixels tall", got.text)
	}
}

func TestTileImage_WhenTheRequestIsRefused_ShouldAnswerItsErrorCode(t *testing.T) {
	h := newHarness(t)
	for _, tc := range []struct {
		name  string
		query string
		code  string
	}{
		{name: "malformed notation", query: "q=1x2m", code: "invalid_notation"},
		{name: "too many tiles", query: "q=" + strings.Repeat("1z", 41), code: "too_many_tiles"},
		{name: "height below the floor", query: "q=1z&h=15", code: "invalid_height"},
		{name: "height not a number", query: "q=1z&h=big", code: "invalid_height"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			got := h.internal(http.MethodGet, "/tiles?"+tc.query)
			if got.status != http.StatusBadRequest || got.body["error"] != tc.code {
				t.Errorf("GET tiles?%s = %d %v, want 400 %s", tc.query, got.status, got.body, tc.code)
			}
		})
	}
}

func TestTileImage_WhenCallerLacksTheInternalSecret_ShouldAnswer401(t *testing.T) {
	h := newHarness(t)

	got := h.get("/tiles?q=1z")
	if got.status != http.StatusUnauthorized || got.body["error"] != "Unauthorized" {
		t.Errorf("GET tiles = %d %v, want 401", got.status, got.body)
	}
}
