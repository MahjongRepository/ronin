// Package pairing draws the tables of a tournament round from player ids alone. A table lists its four seats from
// East to North; players too few to fill the tables leave Vacant seats, spread over the last ones.
package pairing

import (
	"cmp"
	"math/rand/v2"
	"slices"
)

const (
	TableSize = 4
	Vacant    = ""

	vacantSeat = -1

	searchWorkLimit = 2_000_000
)

// Random seats the players by chance alone.
func Random(players []string) [][]string {
	drawn := slices.Clone(players)
	shuffle(drawn)

	var tables [][]string
	for _, size := range playersPerTable(len(drawn)) {
		table := append(slices.Clone(drawn[:size]), slices.Repeat([]string{Vacant}, TableSize-size)...)
		shuffle(table)
		tables = append(tables, table)
		drawn = drawn[size:]
	}

	return tables
}

func shuffle[T any](items []T) {
	rand.Shuffle(len(items), func(i, j int) { items[i], items[j] = items[j], items[i] })
}

func playersPerTable(playerCount int) []int {
	sizes := make([]int, (playerCount+TableSize-1)/TableSize)
	for i := range sizes {
		sizes[i] = TableSize
	}

	for vacant := range len(sizes)*TableSize - playerCount {
		sizes[len(sizes)-1-vacant%len(sizes)]--
	}

	return sizes
}

// Swiss seats the players, ordered best first, with neighbours in that order who have met
// least in the earlier tables, each at the winds they had least; the first table is the leaders'.
func Swiss(ranked []string, earlier [][]string) [][]string {
	if len(ranked) == 0 {
		return nil
	}

	past := newHistory(ranked, earlier)
	sizes := playersPerTable(len(ranked))
	s := search{met: past.met, tableStart: tableStarts(sizes)}
	s.fill(nil, indexes(len(ranked)), nil, 0)

	var tables [][]string
	left := s.best
	for _, size := range sizes {
		tables = append(tables, past.seatByWind(ranked, left[:size]))
		left = left[size:]
	}

	return tables
}

func tableStarts(sizes []int) []int {
	var starts []int
	for _, size := range sizes {
		starts = append(starts, slices.Repeat([]int{len(starts)}, size)...)
	}

	return starts
}

func indexes(n int) []int {
	all := make([]int, n)
	for i := range all {
		all[i] = i
	}

	return all
}

type history struct {
	met [][]int
	sat [][TableSize]int
}

func newHistory(players []string, earlier [][]string) history {
	index := make(map[string]int, len(players))
	past := history{met: make([][]int, len(players)), sat: make([][TableSize]int, len(players))}
	for i, id := range players {
		index[id] = i
		past.met[i] = make([]int, len(players))
	}

	for _, table := range earlier {
		for wind, id := range table {
			player, isPlaying := index[id]
			if !isPlaying {
				continue
			}

			past.sat[player][wind]++
			for _, other := range table {
				if opponent, ok := index[other]; ok && opponent != player {
					past.met[player][opponent]++
				}
			}
		}
	}

	return past
}

func (h history) seatByWind(players []string, table []int) []string {
	drawn := append(slices.Clone(table), slices.Repeat([]int{vacantSeat}, TableSize-len(table))...)
	shuffle(drawn)

	var best []int
	bestCost := 0
	forEachOrder(drawn, 0, func(order []int) {
		cost := 0
		for wind, player := range order {
			if player != vacantSeat {
				cost += h.sat[player][wind]
			}
		}

		if best == nil || cost < bestCost {
			best, bestCost = slices.Clone(order), cost
		}
	})

	seated := make([]string, len(best))
	for wind, player := range best {
		seated[wind] = Vacant
		if player != vacantSeat {
			seated[wind] = players[player]
		}
	}

	return seated
}

func forEachOrder(items []int, from int, visit func([]int)) {
	if from == len(items) {
		visit(items)
		return
	}

	for i := from; i < len(items); i++ {
		items[from], items[i] = items[i], items[from]
		forEachOrder(items, from+1, visit)
		items[from], items[i] = items[i], items[from]
	}
}

type search struct {
	met        [][]int
	tableStart []int
	best       []int
	bestCost   int
	work       int
}

// fill seats the next player after seated, table by table, and keeps the full seating of the lowest repeat
// cost; candidates are those who may still join the open table, and free and candidates stay best first.
func (s *search) fill(seated, free, candidates []int, cost int) {
	if len(free) == 0 {
		s.best, s.bestCost = slices.Clone(seated), cost
		return
	}

	open := seated[s.tableStart[len(seated)]:]
	if len(open) == 0 {
		s.fill(append(seated, free[0]), free[1:], free[1:], cost)
		return
	}

	for _, next := range s.cheapestFirst(open, candidates) {
		nextCost := cost + s.repeatCost(open, next)
		if s.best != nil && (nextCost >= s.bestCost || s.work > searchWorkLimit) {
			return
		}

		candidates = without(candidates, next)
		s.fill(append(seated, next), without(free, next), candidates, nextCost)
	}
}

func (s *search) cheapestFirst(table, candidates []int) []int {
	s.work += len(candidates)
	return slices.SortedStableFunc(slices.Values(candidates), func(a, b int) int {
		return cmp.Compare(s.repeatCost(table, a), s.repeatCost(table, b))
	})
}

func (s *search) repeatCost(table []int, player int) int {
	total := 0
	for _, seated := range table {
		met := s.met[player][seated]
		total += met * met
	}

	return total
}

func without(players []int, left int) []int {
	kept := make([]int, 0, len(players))
	for _, player := range players {
		if player != left {
			kept = append(kept, player)
		}
	}

	return kept
}
