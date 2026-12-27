package score

import (
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
)

const (
	manganBase          = 2000
	hanemanBase         = 3000
	baimanBase          = 4000
	sanbaimanBase       = 6000
	yakumanBase         = 8000
	paymentRounding     = 100
	manganHan           = 5
	hanemanHan          = 6
	baimanHan           = 8
	sanbaimanHan        = 11
	kazoeHan            = 13
	basePointsHanOffset = 2
)

// HonbaBonus returns what each payer of a win adds for honba repeat counters worth honbaValue
// each: the whole value from a ron's discarder, an even share from each of a tsumo's payers.
func HonbaBonus(win Win, honba, honbaValue, tsumoPayers int) int {
	if win.IsTsumo() {
		return honba * honbaValue / tsumoPayers
	}

	return honba * honbaValue
}

func NagashiMangan(seatWind tile.Wind) play.Payment {
	shares := sharesOf(manganBase)
	if seatWind == tile.East {
		return play.DealerTsumoPayment{NonDealer: shares.double}
	}

	return play.TsumoPayment{Dealer: shares.double, NonDealer: shares.single}
}

type shares struct {
	single    int
	double    int
	quadruple int
	sextuple  int
}

func sharesOf(rounded int) shares {
	return shares{single: rounded, double: 2 * rounded, quadruple: 4 * rounded, sextuple: 6 * rounded}
}

type points struct {
	han     int
	fu      int
	yakuman int
}

func (p points) value() play.Value {
	if p.yakuman == 0 {
		return play.Han{Han: p.han, Fu: p.fu}
	}

	hasFu := p.fu > 0
	return play.Yakuman{Count: p.yakuman, Fu: play.Option[int]{Value: p.fu, OK: hasFu}}
}

func paymentOf(won points, win Win, seatWind tile.Wind, honba int, rules Rules) (
	play.Option[play.Limit], play.Payment,
) {
	limit, paid := limitAndShares(won, rules)
	bonus := HonbaBonus(win, honba, rules.HonbaValue, rules.Table.OpponentCount())
	isDealer := seatWind == tile.East
	switch {
	case win.IsTsumo() && isDealer:
		return limit, play.DealerTsumoPayment{NonDealer: paid.double + bonus}
	case win.IsTsumo():
		return limit, play.TsumoPayment{Dealer: paid.double + bonus, NonDealer: paid.single + bonus}
	case isDealer:
		return limit, play.RonPayment{Discarder: paid.sextuple + bonus}
	default:
		return limit, play.RonPayment{Discarder: paid.quadruple + bonus}
	}
}

func limitAndShares(won points, rules Rules) (play.Option[play.Limit], shares) {
	switch {
	case won.yakuman > 0:
		return play.Some(play.LimitYakuman), sharesOf(yakumanBase * won.yakuman)
	case won.han < manganHan:
		return hanFuShares(won.han, won.fu, rules)
	default:
		limit, rounded := limitTier(won.han, rules.KazoeYakuman)
		return play.Some(limit), sharesOf(rounded)
	}
}

func limitTier(han int, kazoeYakuman bool) (play.Limit, int) {
	switch {
	case han >= kazoeHan && kazoeYakuman:
		return play.LimitYakuman, yakumanBase
	case han >= sanbaimanHan:
		return play.LimitSanbaiman, sanbaimanBase
	case han >= baimanHan:
		return play.LimitBaiman, baimanBase
	case han >= hanemanHan:
		return play.LimitHaneman, hanemanBase
	default:
		return play.LimitMangan, manganBase
	}
}

func hanFuShares(han, fu int, rules Rules) (play.Option[play.Limit], shares) {
	basePoints := fu << (basePointsHanOffset + han)
	single := nextMultipleOf(basePoints, paymentRounding)
	isKiriage := rules.KiriageMangan && ((han == 4 && fu == 30) || (han == 3 && fu == 60))
	if single > manganBase || isKiriage {
		return play.Some(play.LimitMangan), sharesOf(manganBase)
	}

	return play.Option[play.Limit]{}, shares{
		single:    single,
		double:    nextMultipleOf(2*basePoints, paymentRounding),
		quadruple: nextMultipleOf(4*basePoints, paymentRounding),
		sextuple:  nextMultipleOf(6*basePoints, paymentRounding),
	}
}
