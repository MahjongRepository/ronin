package achievements

import (
	"bytes"
	"slices"
)

type Visits struct {
	Days       int
	BestStreak int
}

type Learning struct {
	Visited bool
	Lessons []string
}

type IDSet []byte

func bitOf(id int) (int, byte) {
	bit := (id/1000-1)*128 + id%1000 - 1

	return bit / 8, 1 << (bit % 8)
}

func (s IDSet) Has(id int) bool {
	index, mask := bitOf(id)

	return index < len(s) && s[index]&mask != 0
}

func (s IDSet) With(ids ...int) IDSet {
	set := append(IDSet{}, s...)
	for _, id := range ids {
		index, mask := bitOf(id)
		if index >= len(set) {
			set = append(set, make(IDSet, index+1-len(set))...)
		}

		set[index] |= mask
	}

	return set
}

func (s IDSet) Without(other IDSet) IDSet {
	set := append(IDSet{}, s...)
	for i := range min(len(set), len(other)) {
		set[i] &^= other[i]
	}

	return bytes.TrimRight(set, "\x00")
}

type Evaluation struct {
	Values   map[int]int
	Unlocked IDSet
}

type Medals struct {
	Gold   int `json:"gold"`
	Silver int `json:"silver"`
	Bronze int `json:"bronze"`
}

func (e Evaluation) Medals(withPrivate bool) Medals {
	var medals Medals

	count := func(id int, tier Tier) {
		if !e.Unlocked.Has(id) {
			return
		}

		switch tier {
		case Gold:
			medals.Gold++
		case Silver:
			medals.Silver++
		case Bronze:
			medals.Bronze++
		}
	}

	for _, group := range catalogue {
		if group.Private && !withPrivate {
			continue
		}

		for _, series := range group.Series {
			for _, grade := range series.Grades {
				count(grade.ID, grade.Tier)
			}
		}

		for _, single := range group.Singles {
			count(single.ID, single.Tier)
		}
	}

	return medals
}

var catalogueValues, catalogueGrades = catalogueSize()

func catalogueSize() (int, int) {
	values, grades := 0, 0

	for _, group := range catalogue {
		values += len(group.Series) + len(group.Singles)
		grades += len(group.Singles)

		for _, series := range group.Series {
			grades += len(series.Grades)
		}
	}

	return values, grades
}

func Evaluate(progress Progress, visits Visits, learning Learning) Evaluation {
	values := make(map[int]int, catalogueValues)
	reached := make([]int, 0, catalogueGrades)

	for _, group := range catalogue {
		for _, series := range group.Series {
			value := series.rule.value(&progress, visits, &learning)
			values[series.ID()] = value

			for _, grade := range series.Grades {
				if value >= grade.Target {
					reached = append(reached, grade.ID)
				}
			}
		}

		for _, single := range group.Singles {
			if len(single.Parts) > 0 {
				continue
			}

			value := single.rule.value(&progress, visits, &learning)
			values[single.ID] = value

			if value >= single.Target {
				reached = append(reached, single.ID)
			}
		}
	}

	unlocked := IDSet{}.With(reached...)

	var completed []int

	for _, group := range catalogue {
		for _, single := range group.Singles {
			if len(single.Parts) == 0 {
				continue
			}

			value := unlocked.count(single.Parts)
			values[single.ID] = value

			if value >= single.Target {
				completed = append(completed, single.ID)
			}
		}
	}

	return Evaluation{Values: values, Unlocked: unlocked.With(completed...)}
}

type Unlock struct {
	ID   int
	Tier Tier
}

func NewlyUnlocked(before, after Progress) []Unlock {
	gained := Evaluate(after, Visits{}, Learning{}).Unlocked.Without(Evaluate(before, Visits{}, Learning{}).Unlocked)

	var unlocks []Unlock

	add := func(id int, tier Tier) {
		if gained.Has(id) {
			unlocks = append(unlocks, Unlock{ID: id, Tier: tier})
		}
	}

	for _, group := range catalogue {
		for _, series := range group.Series {
			for _, grade := range series.Grades {
				add(grade.ID, grade.Tier)
			}
		}

		for _, single := range group.Singles {
			add(single.ID, single.Tier)
		}
	}

	return unlocks
}

func (s IDSet) count(ids []int) int {
	count := 0
	for _, id := range ids {
		if s.Has(id) {
			count++
		}
	}

	return count
}

func (r rule) value(progress *Progress, visits Visits, learning *Learning) int {
	value := 0

	switch r.kind {
	case sum:
		for _, slot := range r.slots {
			value += progress[slot]
		}
	case visitDays:
		value = visits.Days
	case bestVisitStreak:
		value = visits.BestStreak
	case learnVisited:
		if learning.Visited {
			value = 1
		}
	case lessonFinished:
		if slices.Contains(learning.Lessons, r.lesson) {
			value = 1
		}
	}

	return value
}
