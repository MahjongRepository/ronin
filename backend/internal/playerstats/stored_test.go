package playerstats

import (
	"encoding/json"
	"testing"

	"github.com/google/go-cmp/cmp"
)

func TestStored_WhenEveryCounterDiffers_ShouldKeepEachInItsPersistedSlot(t *testing.T) {
	const row = `[[1,2,3,4,13,14,15,16,18,19,20,-29,11,17,21,22,23,24,25,26,27,28,8,3,30,31,32,33,34,35,36,37,38],{"1":5,"22":6},[{"game_id":"old","seat":1,"round":2,"yaku":[102]}]]`
	want := Stored{
		Places: [4]int{1, 2, 3, 4}, Yaku: map[int]int{1: 5, 22: 6}, WinsBelowMangan: 8, WinsYakuman: 3,
		Yakuman: []YakumanWin{{GameID: "old", Seat: 1, Round: 2, Yaku: []int{102}}},
		Rounds:  13, WinsRiichi: 14, WinsOpen: 15, WinsDama: 16, DealIns: 18, Riichi: 19, Called: 20, ScoreDelta: -29, Negative: 11, Tsumo: 17, WinPoints: 21, WinTurns: 22, MaxDealerRepeats: 23, ExhaustiveDraws: 24, TenpaiAtDraw: 25, DealInPoints: 26, RiichiDealIns: 27, CalledDealIns: 28, WinHan: 30, DealerRounds: 31, DealerWins: 32, RiichiChasing: 33, RiichiChased: 34, RiichiTurns: 35, WinsUradora: 36, RiichiMultiWait: 37, RiichiFuriten: 38,
	}

	var got Stored
	err := json.Unmarshal([]byte(row), &got)
	if err != nil {
		t.Fatal(err)
	}
	if diff := cmp.Diff(want, got); diff != "" {
		t.Errorf("the row as stats (-want +got):\n%s", diff)
	}

	written, err := json.Marshal(want)
	if err != nil {
		t.Fatal(err)
	}
	if diff := cmp.Diff(row, string(written)); diff != "" {
		t.Errorf("the stats as a row (-want +got):\n%s", diff)
	}
}
