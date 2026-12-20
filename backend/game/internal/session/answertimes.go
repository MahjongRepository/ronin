package session

import (
	"slices"
	"time"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
)

const logAnswerTimes = "answer times"

type answerTimes struct {
	turns    []time.Duration
	calls    []time.Duration
	timeouts int
}

func (g *game) recordAnswer(seat tile.Seat, took time.Duration) {
	times := &g.answerTimes[seat.Index()]
	if g.wait.kind == waitTurn {
		times.turns = append(times.turns, took)
		return
	}

	times.calls = append(times.calls, took)
}

func (g *game) recordTimeout(seat tile.Seat) {
	g.answerTimes[seat.Index()].timeouts++
}

func (g *game) logAnswerTimes() {
	for seat := range g.ruleset.Table().Seats() {
		times := g.answerTimes[seat.Index()]
		if len(times.turns) == 0 && len(times.calls) == 0 && times.timeouts == 0 {
			continue
		}

		attrs := []any{"seat", seat.Index(), "player", g.roster.Names[seat.Index()]}
		attrs = append(attrs, durationSummary("turn", times.turns)...)
		attrs = append(attrs, durationSummary("call", times.calls)...)
		g.log.Info(logAnswerTimes, append(attrs, "timeouts", times.timeouts)...)
	}
}

func durationSummary(prefix string, samples []time.Duration) []any {
	attrs := []any{prefix + "s", len(samples)}
	if len(samples) == 0 {
		return attrs
	}

	sorted := slices.Sorted(slices.Values(samples))
	var total time.Duration
	for _, d := range sorted {
		total += d
	}

	return append(attrs,
		prefix+"_mean_ms", (total / time.Duration(len(sorted))).Milliseconds(),
		prefix+"_p50_ms", nearestRank(sorted, 50).Milliseconds(),
		prefix+"_p90_ms", nearestRank(sorted, 90).Milliseconds(),
		prefix+"_max_ms", sorted[len(sorted)-1].Milliseconds(),
	)
}

func nearestRank(sorted []time.Duration, percent int) time.Duration {
	rank := (percent*len(sorted) + 99) / 100
	return sorted[max(rank, 1)-1]
}
