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
		"all": {"shanten": 0, "kinds": 1, "tiles": 3, "improving": [{"tile": "1z", "left": 3, "irregular": false}]},
		"regular": {"shanten": 0, "kinds": 1, "tiles": 3, "improving": [{"tile": "1z", "left": 3, "irregular": false}]}
	}`
	completePairAnalysis = `{
		"hand": ["1z", "1z"],
		"all": {"shanten": -1, "discards": [{"discard": "1z", "shanten": 0, "kinds": 1, "tiles": 2,
			"improving": [{"tile": "1z", "left": 2, "irregular": false}]}]},
		"regular": {"shanten": -1, "discards": [{"discard": "1z", "shanten": 0, "kinds": 1, "tiles": 2,
			"improving": [{"tile": "1z", "left": 2, "irregular": false}]}]}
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

func TestAnalyzeHand_WhenTheHandIsOneShantenOrMore_ShouldAnswerItsSecondStep(t *testing.T) {
	h := newHarness(t)

	got := h.internal(http.MethodGet, "/analysis/hand?q=1133m5577p99s123z")
	if got.status != http.StatusOK {
		t.Fatalf("GET analysis = %d %s, want 200", got.status, got.text)
	}

	all, _ := got.body["all"].(map[string]any)
	if all["second_step"] != float64(27) {
		t.Errorf("all second_step = %v, want 27", all["second_step"])
	}
}

func TestAnalyzeHand_WhenCallerLacksTheInternalSecret_ShouldAnswer401(t *testing.T) {
	h := newHarness(t)

	got := h.get("/analysis/hand?q=1z")
	if got.status != http.StatusUnauthorized || got.body["error"] != "Unauthorized" {
		t.Errorf("GET analysis = %d %v, want 401", got.status, got.body)
	}
}

func TestAnalyzeHand_WhenTheHandIsNotAnalysable_ShouldAnswer400WithItsCode(t *testing.T) {
	h := newHarness(t)
	for _, tc := range []struct {
		q    string
		code string
	}{
		{q: "5x", code: "invalid_notation"},
		{q: "11111m", code: "too_many_copies"},
		{q: "123456789m123456p", code: "too_many_tiles"},
		{q: "123m", code: "invalid_tile_count"},
	} {
		got := h.internal(http.MethodGet, "/analysis/hand?q="+tc.q)
		if got.status != http.StatusBadRequest || !cmp.Equal(got.body, map[string]any{"error": tc.code}) {
			t.Errorf("GET analysis %s = %d %v, want 400 %s", tc.q, got.status, got.body, tc.code)
		}
	}
}
