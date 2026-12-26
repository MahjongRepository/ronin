package game

import (
	"cmp"
	"slices"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine/internal/rules"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
)

const (
	scorePerTenth  = 100
	tenthsPerPoint = 10
)

type position struct {
	roundNumber   uint32
	dealer        tile.Seat
	wind          tile.Wind
	uniqueDealers int
	honba         int
}

func (p position) after(result play.RoundResult, table tile.Table) position {
	honba, dealerStays := p.honba+1, false
	switch result := result.(type) {
	case play.Abortive:
		dealerStays = true
	case play.ExhaustiveDraw:
		dealerStays = slices.ContainsFunc(result.Tenpai, func(hand play.ShownHand) bool {
			return hand.Seat == p.dealer
		})
	case play.Tsumo:
		honba, dealerStays = p.afterWins([]play.WinResult{result.Win})
	case play.Ron:
		honba, dealerStays = p.afterWins(result.Wins)
	}

	next := p
	next.roundNumber++
	next.honba = honba
	if !dealerStays {
		next.dealer = table.Next(p.dealer)
		next.uniqueDealers++
		next.wind = windOf(next.uniqueDealers, table)
	}

	return next
}

func (p position) afterWins(wins []play.WinResult) (honba int, dealerStays bool) {
	if slices.ContainsFunc(wins, func(win play.WinResult) bool { return win.Winner == p.dealer }) {
		return p.honba + 1, true
	}

	return 0, false
}

func windOf(uniqueDealers int, table tile.Table) tile.Wind {
	switch (uniqueDealers - 1) / table.SeatCount() {
	case int(tile.East):
		return tile.East
	case int(tile.South):
		return tile.South
	default:
		return tile.West
	}
}

func gameEndCause(
	ended, next position,
	result play.RoundResult,
	scores [tile.MaxSeats]int,
	firstDealer tile.Seat,
	ruleset play.Ruleset,
) (play.GameEndCause, bool) {
	settings, table, winds := rules.Of(ruleset), ruleset.Table(), ruleset.Length().Winds()
	playing := scores[:table.SeatCount()]
	if slices.ContainsFunc(playing, settings.Tobi.Busts) {
		return play.EndTobi, true
	}

	targetCause := play.EndTargetReached
	if int(ended.wind) < winds {
		targetCause = play.EndLength
	}

	fullLengthDealers := winds * table.SeatCount()
	if next.dealer == ended.dealer && next.uniqueDealers >= fullLengthDealers {
		_, isAbortive := result.(play.Abortive)
		dealerFirstAtTarget := isFirst(next.dealer, scores, firstDealer, settings, table) &&
			scores[next.dealer.Index()] >= settings.WinningScoreThreshold
		if !settings.Agariyame || isAbortive || !dealerFirstAtTarget {
			return 0, false
		}

		return targetCause, true
	}

	hasWinner := slices.ContainsFunc(playing, func(score int) bool {
		return score >= settings.WinningScoreThreshold
	})
	if next.uniqueDealers > fullLengthDealers && (hasWinner || !settings.Extension) {
		return targetCause, true
	}

	if next.uniqueDealers > fullLengthDealers+table.SeatCount() {
		return play.EndExtensionLimit, true
	}

	return 0, false
}

func isFirst(
	seat tile.Seat, scores [tile.MaxSeats]int, firstDealer tile.Seat, settings rules.Ruleset, table tile.Table,
) bool {
	first := placementOrder(scores, firstDealer, table)[0]
	return first == seat || (settings.SplitTiedPlaces && scores[seat.Index()] == scores[first.Index()])
}

func finalStandings(
	scores [tile.MaxSeats]int,
	riichiSticks int,
	firstDealer tile.Seat,
	cause play.GameEndCause,
	ruleset rules.Ruleset,
	table tile.Table,
) play.Standings {
	order := placementOrder(scores, firstDealer, table)
	var scoresByOrder [tile.MaxSeats]int
	for i, seat := range order {
		scoresByOrder[i] = scores[seat.Index()]
	}

	places := placesOf(scoresByOrder, ruleset.SplitTiedPlaces, table)
	if ruleset.LeftoverRiichiSticksToFirst {
		scoresByOrder = withLeftoverSticks(scoresByOrder, places, riichiSticks*ruleset.RiichiStickValue, table)
	}

	pointsByOrder := finalPoints(scoresByOrder, places, ruleset, table)
	standings := play.Standings{Cause: cause}
	for i, seat := range order {
		standings.Scores[seat.Index()] = scoresByOrder[i]
		standings.Placements[seat.Index()] = places[i] + 1
		standings.Points[seat.Index()] = pointsByOrder[i]
	}

	return standings
}

func placementOrder(scores [tile.MaxSeats]int, firstDealer tile.Seat, table tile.Table) []tile.Seat {
	return appendByPlacement(make([]tile.Seat, 0, tile.MaxSeats), scores, firstDealer, table)
}

func appendByPlacement(
	order []tile.Seat, scores [tile.MaxSeats]int, firstDealer tile.Seat, table tile.Table,
) []tile.Seat {
	order = slices.AppendSeq(order, table.Seats())
	slices.SortFunc(order, func(a, b tile.Seat) int {
		return cmp.Or(
			cmp.Compare(scores[b.Index()], scores[a.Index()]),
			cmp.Compare(table.Distance(a, firstDealer), table.Distance(b, firstDealer)),
		)
	})
	return order
}

func placesOf(scoresByOrder [tile.MaxSeats]int, splitTies bool, table tile.Table) [tile.MaxSeats]int {
	var places [tile.MaxSeats]int
	for i := range table.SeatCount() {
		places[i] = i
		if splitTies && i > 0 && scoresByOrder[i] == scoresByOrder[i-1] {
			places[i] = places[i-1]
		}
	}

	return places
}

func withLeftoverSticks(
	scoresByOrder, places [tile.MaxSeats]int, leftover int, table tile.Table,
) [tile.MaxSeats]int {
	leaders := 0
	for _, place := range places[:table.SeatCount()] {
		if place == 0 {
			leaders++
		}
	}

	shares := evenShares(leftover/scorePerTenth, leaders)
	for i, share := range shares {
		scoresByOrder[i] += share * scorePerTenth
	}

	return scoresByOrder
}

func evenShares(total, count int) []int {
	share, remainder := total/count, total%count
	if remainder < 0 {
		share, remainder = share-1, remainder+count
	}

	shares := make([]int, count)
	for i := range shares {
		shares[i] = share
		if i < remainder {
			shares[i]++
		}
	}

	return shares
}

func finalPoints(
	scoresByOrder, places [tile.MaxSeats]int, ruleset rules.Ruleset, table tile.Table,
) [tile.MaxSeats]int {
	seatCount := table.SeatCount()
	var bonuses [tile.MaxSeats]int
	for i, uma := range ruleset.Uma[:seatCount] {
		bonuses[i] = uma * tenthsPerPoint
	}

	bonuses[0] += (ruleset.TargetScore - ruleset.StartingScore) * seatCount / scorePerTenth
	var points [tile.MaxSeats]int
	for first := 0; first < seatCount; {
		next := first + 1
		for next < seatCount && places[next] == places[first] {
			next++
		}

		shares := evenShares(sum(bonuses[first:next]), next-first)
		for i, share := range shares {
			points[first+i] = (scoresByOrder[first+i]-ruleset.TargetScore)/scorePerTenth + share
		}

		first = next
	}

	if ruleset.RoundFinalPoints {
		return roundedPoints(points, table)
	}

	return points
}

func sum(values []int) int {
	total := 0
	for _, v := range values {
		total += v
	}

	return total
}

func roundedPoints(points [tile.MaxSeats]int, table tile.Table) [tile.MaxSeats]int {
	total := sum(points[:table.SeatCount()])
	rounded := points
	for place := 1; place < table.SeatCount(); place++ {
		rounded[place] = roundedToWholePoint(points[place])
		total -= rounded[place]
	}

	rounded[0] = total
	return rounded
}

func roundedToWholePoint(tenths int) int {
	half := tenthsPerPoint / 2
	if tenths < 0 {
		return -((-tenths + half) / tenthsPerPoint * tenthsPerPoint)
	}

	return (tenths + half) / tenthsPerPoint * tenthsPerPoint
}
