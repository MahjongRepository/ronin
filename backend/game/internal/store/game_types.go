package store

const (
	GameTypeHanchan       = "hanchan"
	GameTypeTonpusen      = "tonpusen"
	GameTypeSanmaHanchan  = "sanma_hanchan"
	GameTypeSanmaTonpusen = "sanma_tonpusen"
)

const (
	fourPlayerSeats  = 4
	threePlayerSeats = 3
)

func seatsOf(gameType string) int {
	if gameType == GameTypeSanmaHanchan || gameType == GameTypeSanmaTonpusen {
		return threePlayerSeats
	}

	return fourPlayerSeats
}
