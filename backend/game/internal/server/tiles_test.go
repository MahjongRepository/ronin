package server_test

import (
	"net/http"
	"testing"
)

func TestTileImage_WhenCallerLacksTheInternalSecret_ShouldAnswer401(t *testing.T) {
	h := newHarness(t)

	got := h.get("/tiles?q=1z")
	if got.status != http.StatusUnauthorized || got.body["error"] != "Unauthorized" {
		t.Errorf("GET tiles = %d %v, want 401", got.status, got.body)
	}
}
