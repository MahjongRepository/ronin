package achievements

import "bytes"

type Visits struct {
	Days       int
	BestStreak int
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

func Evaluate(progress Progress, visits Visits) Evaluation {
	values := make(map[int]int)

	var unlockedGrades []int

	for _, group := range catalogue {
		for _, series := range group.Series {
			value := series.rule.value(progress, visits, nil)
			values[series.ID()] = value

			for _, grade := range series.Grades {
				if value >= grade.Target {
					unlockedGrades = append(unlockedGrades, grade.ID)
				}
			}
		}
	}

	gradeSet := IDSet{}.With(unlockedGrades...)

	var unlockedSingles []int

	for _, group := range catalogue {
		for _, single := range group.Singles {
			value := single.rule.value(progress, visits, gradeSet)
			values[single.ID] = value

			if value >= single.Target {
				unlockedSingles = append(unlockedSingles, single.ID)
			}
		}
	}

	return Evaluation{Values: values, Unlocked: gradeSet.With(unlockedSingles...)}
}

func (r rule) value(progress Progress, visits Visits, unlockedGrades IDSet) int {
	value := 0

	switch r.kind {
	case sum:
		for _, slot := range r.slots {
			value += progress[slot]
		}
	case each:
		for _, slot := range r.slots {
			if progress[slot] > 0 {
				value++
			}
		}
	case grades:
		for _, id := range r.grades {
			if unlockedGrades.Has(id) {
				value++
			}
		}
	case visitDays:
		value = visits.Days
	case bestVisitStreak:
		value = visits.BestStreak
	}

	return value
}
