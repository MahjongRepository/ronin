package tenhoulog_test

import (
	"maps"
	"testing"

	"github.com/MahjongRepository/ronin/backend/game_v2/internal/tenhou/tenhoulog"
)

const (
	tenhouTsumoID  = 0
	tenhouPinfuID  = 7
	tenhouTanyaoID = 8
	tenhouIipeiID  = 9
)

func pinfuTanyaoRon() tenhoulog.Win {
	return tenhoulog.Win{
		ID: "made-up/0/0", LogID: "made-up", Aka: true, Kuitan: true,
		Who: 1, FromWho: 2,
		Closed:         []int{4, 8, 12, 20, 24, 28, 40, 44, 48, 64, 65, 92, 96, 100},
		WinTile:        12,
		DoraIndicators: []int{72},
		Fu:             30,
		Points:         2000,
		Yaku:           [][2]int{{tenhouPinfuID, 1}, {tenhouTanyaoID, 1}},
		ScoreDeltas:    []int{0, 2000, -2000, 0},
	}
}

func TestCompare_WhenTenhouPaidOtherwise_ShouldReportEachDisagreement(t *testing.T) {
	win := pinfuTanyaoRon()
	win.Points += 100
	win.ScoreDeltas = []int{0, 0, 0, 0}
	win.Limit = 5
	win.Yaku = append(win.Yaku, [2]int{tenhouIipeiID, 1})

	got := map[tenhoulog.Check]bool{}
	for _, mismatch := range tenhoulog.Compare([]tenhoulog.Win{win}) {
		got[mismatch.Check] = true
	}

	want := map[tenhoulog.Check]bool{
		tenhoulog.CheckHanFu: true, tenhoulog.CheckYaku: true, tenhoulog.CheckLimit: true,
		tenhoulog.CheckPoints: true, tenhoulog.CheckDeltas: true,
	}
	if !maps.Equal(got, want) {
		t.Errorf("Compare reported %v, want %v", got, want)
	}
}
