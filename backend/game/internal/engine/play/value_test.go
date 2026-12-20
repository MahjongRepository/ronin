package play_test

import (
	"testing"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
)

func TestPaymentSum_ShouldAddWhatEveryPayerPays(t *testing.T) {
	for _, c := range []struct {
		name    string
		payment play.Payment
		want    int
	}{
		{name: "ron", payment: play.RonPayment{Discarder: 7700}, want: 7700},
		{name: "tsumo", payment: play.TsumoPayment{Dealer: 3900, NonDealer: 2000}, want: 7900},
		{name: "dealer tsumo", payment: play.DealerTsumoPayment{NonDealer: 4000}, want: 12000},
	} {
		t.Run(c.name, func(t *testing.T) {
			if got := c.payment.Sum(3); got != c.want {
				t.Errorf("%#v Sum = %d, want %d", c.payment, got, c.want)
			}
		})
	}
}
