package hand

import "testing"

const (
	copiesPerSuitKind   = 5
	suitCountCombos     = copiesPerSuitKind * copiesPerSuitKind * copiesPerSuitKind * copiesPerSuitKind * copiesPerSuitKind * copiesPerSuitKind * copiesPerSuitKind * copiesPerSuitKind * copiesPerSuitKind
	suitCountSampleStep = 1953
)

func BenchmarkIsMelds(b *testing.B) {
	var suits []suitCounts
	for index := 0; index < suitCountCombos; index += suitCountSampleStep {
		var suit suitCounts
		for i, rest := 0, index; i < kindsPerSuit; i, rest = i+1, rest/copiesPerSuitKind {
			suit[i] = uint8(rest % copiesPerSuitKind)
		}

		suits = append(suits, suit)
	}

	melds := 0
	for b.Loop() {
		for _, suit := range suits {
			if isMelds(suit) {
				melds++
			}
		}
	}

	b.ReportMetric(float64(melds)/float64(b.N), "melds/op")
}
