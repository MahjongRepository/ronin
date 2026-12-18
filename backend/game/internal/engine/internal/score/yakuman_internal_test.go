package score

import "testing"

func TestHasChuurenPoutouRanks_WhenRanksAreNotTheChuurenShape_ShouldReject(t *testing.T) {
	for _, mpsz := range []string{"111m234m567m899m9m", "11112233488999m", "11123444678999p", "111m1m22m345m678m999m"} {
		t.Run(mpsz, func(t *testing.T) {
			if hasChuurenPoutouRanks(countsOf(t, mpsz)) {
				t.Errorf("hasChuurenPoutouRanks(%s) = true, want false", mpsz)
			}
		})
	}
}

func TestHasChuurenPoutouRanks_WhenEveryRankHoldsTheShapeAndOneMore_ShouldAccept(t *testing.T) {
	for _, mpsz := range []string{
		"11112345678999m",
		"11122345678999p",
		"11123345678999s",
		"11123445678999s",
		"11123455678999s",
		"11123456678999s",
		"11123456778999s",
		"11123456788999s",
		"11123456789999s",
	} {
		t.Run(mpsz, func(t *testing.T) {
			if !hasChuurenPoutouRanks(countsOf(t, mpsz)) {
				t.Errorf("hasChuurenPoutouRanks(%s) = false, want true", mpsz)
			}
		})
	}
}
