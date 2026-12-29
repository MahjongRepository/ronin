package pairing_test

import (
	"fmt"
	"slices"
	"testing"

	"github.com/google/go-cmp/cmp"

	"github.com/MahjongRepository/ronin/backend/lobby/internal/pairing"
)

func rankedPlayers(count int) []string {
	players := make([]string, count)
	for i := range players {
		players[i] = fmt.Sprintf("p%03d", i+1)
	}

	return players
}

func membersOf(tables [][]string) [][]string {
	members := make([][]string, len(tables))
	for i, table := range tables {
		members[i] = slices.Sorted(slices.Values(table))
	}

	return members
}

func countRepeats(tables, earlier [][]string) int {
	repeats := 0
	for _, table := range tables {
		for _, past := range earlier {
			shared := 0
			for _, id := range table {
				if id != pairing.Vacant && slices.Contains(past, id) {
					shared++
				}
			}
			repeats += shared * (shared - 1) / 2
		}
	}

	return repeats
}

func TestRandom_ShouldSeatEveryoneOnceInADrawnOrder(t *testing.T) {
	players := rankedPlayers(160)

	seated := slices.Concat(pairing.Random(players)...)

	if diff := cmp.Diff(players, slices.Sorted(slices.Values(seated))); diff != "" {
		t.Errorf("seated players (-want +got):\n%s", diff)
	}

	if slices.Equal(players, seated) {
		t.Error("the players sit in the order they were given, want a draw")
	}
}

func TestSwiss_WhenTheSearchCannotBeExhausted_ShouldStillSeatEveryone(t *testing.T) {
	players := rankedPlayers(24)
	var earlier [][]string
	for range 8 {
		earlier = append(earlier, pairing.Random(players)...)
	}

	seated := slices.Concat(pairing.Swiss(players, earlier)...)

	if diff := cmp.Diff(players, slices.Sorted(slices.Values(seated))); diff != "" {
		t.Errorf("seated players (-want +got):\n%s", diff)
	}
}

func TestSwiss_ShouldSeatNeighboursInTheRankingWhoHaveMetLeast(t *testing.T) {
	players := rankedPlayers(16)
	cases := []struct {
		name    string
		earlier [][]string
		want    [][]string
	}{
		{"nobody has met", nil, [][]string{
			{"p001", "p002", "p003", "p004"},
			{"p005", "p006", "p007", "p008"},
			{"p009", "p010", "p011", "p012"},
			{"p013", "p014", "p015", "p016"},
		}},
		{"the leaders have met", [][]string{{"p001", "p002", "p003", "p004"}}, [][]string{
			{"p001", "p005", "p006", "p007"},
			{"p002", "p008", "p009", "p010"},
			{"p003", "p011", "p012", "p013"},
			{"p004", "p014", "p015", "p016"},
		}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if diff := cmp.Diff(tc.want, membersOf(pairing.Swiss(players, tc.earlier))); diff != "" {
				t.Errorf("tables (-want +got):\n%s", diff)
			}
		})
	}
}

func TestSwiss_WhenRepeatsCannotBeAvoided_ShouldSeatEveryoneWithTheFewest(t *testing.T) {
	players := rankedPlayers(8)
	earlier := [][]string{players[:4], players[4:]}

	tables := pairing.Swiss(players, earlier)

	if diff := cmp.Diff(players, slices.Sorted(slices.Values(slices.Concat(tables...)))); diff != "" {
		t.Errorf("seated players (-want +got):\n%s", diff)
	}

	if repeats := countRepeats(tables, earlier); repeats != 4 {
		t.Errorf("tables %v repeat %d meetings, want the 4 that two tables of four cannot avoid", tables, repeats)
	}
}

func TestSwiss_WhenRepeatsCannotBeAvoided_ShouldNotGiveOnePairAThirdMeeting(t *testing.T) {
	ranked := []string{"3", "8", "5", "4", "7", "6", "1", "2"}
	earlier := [][]string{
		{"2", "7", "4", "1"},
		{"3", "8", "5", "6"},
		{"4", "3", "7", "8"},
		{"1", "5", "6", "2"},
		{"3", "1", "5", "4"},
		{"8", "2", "7", "6"},
	}

	for _, table := range pairing.Swiss(ranked, earlier) {
		for i, id := range table {
			for _, opponent := range table[i+1:] {
				if met := countRepeats([][]string{{id, opponent}}, earlier); met > 1 {
					t.Errorf("%s and %s meet again after %d games, want nobody past a second meeting", id, opponent, met)
				}
			}
		}
	}
}

func TestSwiss_WhenTheSamePlayersMeetFourTimes_ShouldGiveEachEveryWindOnce(t *testing.T) {
	players := rankedPlayers(4)
	var tables [][]string
	for range 4 {
		tables = append(tables, pairing.Swiss(players, tables)...)
	}

	for wind := range 4 {
		var seated []string
		for _, table := range tables {
			seated = append(seated, table[wind])
		}

		if diff := cmp.Diff(players, slices.Sorted(slices.Values(seated))); diff != "" {
			t.Errorf("players at wind %d over the four games (-want +got):\n%s", wind, diff)
		}
	}
}

func TestDraws_WhenPlayersDoNotFillTheTables_ShouldSpreadTheVacantSeatsOverTheLastOnes(t *testing.T) {
	for count, want := range map[int][]int{1: {1}, 5: {3, 2}, 9: {3, 3, 3}, 10: {4, 3, 3}} {
		players := rankedPlayers(count)
		for name, tables := range map[string][][]string{"Random": pairing.Random(players), "Swiss": pairing.Swiss(players, nil)} {
			var sizes []int
			var seated []string
			for _, table := range tables {
				seatedHere := slices.DeleteFunc(slices.Clone(table), func(id string) bool { return id == pairing.Vacant })
				if len(table) != pairing.TableSize {
					t.Errorf("%s of %d players: table %v, want every seat listed", name, count, table)
				}

				sizes = append(sizes, len(seatedHere))
				seated = append(seated, seatedHere...)
			}

			if diff := cmp.Diff(want, sizes); diff != "" {
				t.Errorf("%s of %d players: players per table (-want +got):\n%s", name, count, diff)
			}

			if diff := cmp.Diff(players, slices.Sorted(slices.Values(seated))); diff != "" {
				t.Errorf("%s of %d players: seated (-want +got):\n%s", name, count, diff)
			}
		}
	}
}

func TestSwiss_WhenShortTablesMetBefore_ShouldStillAvoidRepeatsAndEvenOutTheWinds(t *testing.T) {
	players := rankedPlayers(6)
	earlier := [][]string{{"p001", "p002", "p003", pairing.Vacant}, {"p004", "p005", "p006", pairing.Vacant}}

	tables := pairing.Swiss(players, earlier)

	if repeats := countRepeats(tables, earlier); repeats != 2 {
		t.Errorf("tables %v repeat %d meetings, want the 2 that two tables of three cannot avoid", tables, repeats)
	}

	for _, table := range tables {
		for wind, id := range table {
			if id != pairing.Vacant && (id == earlier[0][wind] || id == earlier[1][wind]) {
				t.Errorf("%s sits at wind %d again in %v", id, wind, tables)
			}
		}
	}
}
