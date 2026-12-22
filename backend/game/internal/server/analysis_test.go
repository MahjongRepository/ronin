package server_test

import (
	"encoding/json"
	"net/http"
	"testing"

	"github.com/google/go-cmp/cmp"
)

const (
	singleTileAnalysis = `{
		"hand": ["1z"],
		"all": {"shanten": 0, "kinds": 1, "tiles": 3, "improving": [{"tile": "1z", "left": 3}]},
		"regular": {"shanten": 0, "kinds": 1, "tiles": 3, "improving": [{"tile": "1z", "left": 3}]}
	}`
	completePairAnalysis = `{
		"hand": ["1z", "1z"],
		"all": {"shanten": -1, "discards": [{"discard": "1z", "shanten": 0, "kinds": 1, "tiles": 2,
			"improving": [{"tile": "1z", "left": 2}]}]},
		"regular": {"shanten": -1, "discards": [{"discard": "1z", "shanten": 0, "kinds": 1, "tiles": 2,
			"improving": [{"tile": "1z", "left": 2}]}]}
	}`
)

func decodeJSON(t *testing.T, text string) map[string]any {
	t.Helper()
	var body map[string]any
	err := json.Unmarshal([]byte(text), &body)
	if err != nil {
		t.Fatalf("decode %q: %v", text, err)
	}

	return body
}

func TestAnalyzeHand_WhenTheHandIsValid_ShouldAnswerTheAnalysisOfItsShape(t *testing.T) {
	h := newHarness(t)
	for _, tc := range []struct {
		name string
		q    string
		want string
	}{
		{name: "3n+1 draws", q: "1z", want: singleTileAnalysis},
		{name: "3n+2 discards", q: "11z", want: completePairAnalysis},
	} {
		t.Run(tc.name, func(t *testing.T) {
			got := h.internal(http.MethodGet, "/analysis/hand?q="+tc.q)
			if got.status != http.StatusOK {
				t.Fatalf("GET analysis %s = %d %s, want 200", tc.q, got.status, got.text)
			}

			if diff := cmp.Diff(decodeJSON(t, tc.want), got.body); diff != "" {
				t.Errorf("GET analysis %s body mismatch (-want +got):\n%s", tc.q, diff)
			}
		})
	}
}

func TestAnalyzeHand_WhenAskedForSanma_ShouldRefuseItsMissingTilesAndAnUnknownMode(t *testing.T) {
	h := newHarness(t)
	for _, tc := range []struct{ query, want string }{
		{query: "q=5m&mode=sanma", want: "unused_kind"},
		{query: "q=1m&mode=tonpusen", want: "invalid_mode"},
	} {
		got := h.internal(http.MethodGet, "/analysis/hand?"+tc.query)
		if got.status != http.StatusBadRequest || got.body["error"] != tc.want {
			t.Errorf("GET analysis %s = %d %v, want 400 %s", tc.query, got.status, got.body, tc.want)
		}
	}
}

func TestAnalyzeHand_WhenCallerLacksTheInternalSecret_ShouldAnswer401(t *testing.T) {
	h := newHarness(t)

	got := h.get("/analysis/hand?q=1z")
	if got.status != http.StatusUnauthorized || got.body["error"] != "Unauthorized" {
		t.Errorf("GET analysis = %d %v, want 401", got.status, got.body)
	}
}
