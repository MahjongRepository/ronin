package store

const (
	GameTypeHanchan      = "hanchan"
	GameTypeSanmaHanchan = "sanma_hanchan"
)

const (
	fourPlayerSeats  = 4
	threePlayerSeats = 3
)

func seatsOf(gameType string) int {
	if gameType == GameTypeSanmaHanchan {
		return threePlayerSeats
	}

	return fourPlayerSeats
}
