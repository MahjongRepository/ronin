package tenhou

import (
	"fmt"
	"slices"
	"strconv"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
	"github.com/MahjongRepository/ronin/backend/game/internal/wire"
)

const (
	winResultName      = "和了"
	nagashiManganName  = "流し満貫"
	allTenpaiName      = "全員聴牌"
	allNotenName       = "全員不聴"
	northDoraName      = "抜きドラ"
	exhaustiveDrawName = "流局"
	yakumanSuffix      = "(役満)"
	pointsSuffix       = "点"
	dealerTsumoSuffix  = "点∀"
)

type payment int

const (
	paidByRon payment = iota + 1
	paidByDealerTsumo
	paidByNonDealerTsumo
)

type handValue struct {
	limit  string
	fu     int
	han    int
	points int
}

func (c *jsonConverter) roundEnded(event wire.Map) {
	switch wire.ResultType(c.r.int(event, wire.KeyResultType)) {
	case wire.ResultTsumo:
		winner := c.readSeat(event, wire.KeyWinnerSeat)
		c.closeKyoku(append([]any{winResultName}, c.winEntries(event, winner)...))
	case wire.ResultRon:
		loser := c.readSeat(event, wire.KeyLoserSeat)
		result := []any{winResultName}
		for _, win := range c.r.objects(event, wire.KeyWinners) {
			result = append(result, c.winEntries(win, loser)...)
		}

		c.closeKyoku(result)
	case wire.ResultExhaustiveDraw:
		c.closeKyoku(c.drawResult(c.exhaustiveDrawName(event), event))
	case wire.ResultAbortiveDraw:
		reason := wire.AbortReason(c.r.str(event, wire.KeyAbortiveReason))
		name, ok := abortName(reason)
		if !ok {
			c.r.fail(fmt.Errorf("unknown abort reason %q", reason))
			return
		}

		c.closeKyoku(c.drawResult(name, event))
	}
}

func (c *jsonConverter) winEntries(win wire.Map, from int) []any {
	winner := c.readSeat(win, wire.KeyWinnerSeat)
	liable := winner
	if _, ok := win.Get(wire.KeyPaoSeat); ok {
		liable = c.readSeat(win, wire.KeyPaoSeat)
	}

	if ura := c.optionalInts(win, wire.KeyUraDora); len(ura) > 0 && len(c.round.ura) == 0 {
		c.round.ura = c.codes(ura)
	}

	paid := paidByRon
	switch {
	case from != winner:
	case winner == c.round.dealer():
		paid = paidByDealerTsumo
	default:
		paid = paidByNonDealerTsumo
	}

	hand := c.r.object(win, wire.KeyHandResult)
	value := handValue{
		limit:  c.r.str(hand, wire.KeyHandLimit),
		fu:     c.r.int(hand, wire.KeyFu),
		han:    c.r.int(hand, wire.KeyHan),
		points: c.r.int(hand, wire.KeyPoints),
	}
	points, ok := pointString(value, paid, c.table)
	if !ok {
		c.r.fail(fmt.Errorf("no Tenhou limit for hand limit %q", value.limit))
	}

	info := append([]any{winner, from, liable, points}, c.yakuStrings(hand)...)
	return []any{c.pointDeltas(win), info}
}

func (c *jsonConverter) pointDeltas(m wire.Map) [tile.MaxSeats]int {
	deltas := c.seatScores(m, wire.KeyScoreChanges)
	for s := range deltas {
		deltas[s] *= wire.ScoreDivisor
	}

	return deltas
}

func (c *jsonConverter) yakuStrings(hand wire.Map) []any {
	var yaku []any
	for _, entry := range c.r.objects(hand, wire.KeyYaku) {
		id := c.r.int(entry, wire.KeyYakuID)
		if id == wire.YakuIDNorthDora {
			yaku = append(yaku, hanString(northDoraName, c.r.int(entry, wire.KeyHan)))
			continue
		}

		tenhouID, yakuman, ok := tenhouYakuID(id)
		name, named := YakuName(tenhouID)
		if !ok || !named {
			c.r.fail(fmt.Errorf("yaku %d has no Tenhou id", id))
			return nil
		}

		if yakuman {
			yaku = append(yaku, name+yakumanSuffix)
		} else {
			yaku = append(yaku, hanString(name, c.r.int(entry, wire.KeyHan)))
		}
	}

	return yaku
}

func hanString(name string, han int) string {
	return name + "(" + strconv.Itoa(han) + "飜)"
}

func pointString(hand handValue, paid payment, table tile.Table) (string, bool) {
	prefix, ok := limitPrefix(hand)
	if !ok {
		return "", false
	}

	switch paid {
	case paidByRon:
		return prefix + strconv.Itoa(hand.points*wire.ScoreDivisor) + pointsSuffix, true
	case paidByDealerTsumo:
		return prefix + strconv.Itoa(hand.points/table.OpponentCount()*wire.ScoreDivisor) + dealerTsumoSuffix, true
	case paidByNonDealerTsumo:
		seats := table.SeatCount()
		nonDealerShare := (hand.points + seats - 1) / seats
		dealerShare := hand.points - (table.OpponentCount()-1)*nonDealerShare
		return prefix + strconv.Itoa(nonDealerShare*wire.ScoreDivisor) + "-" +
			strconv.Itoa(dealerShare*wire.ScoreDivisor) + pointsSuffix, true
	}

	return "", false
}

func limitPrefix(hand handValue) (string, bool) {
	switch hand.limit {
	case wire.HandLimitNone:
		return strconv.Itoa(hand.fu) + "符" + strconv.Itoa(hand.han) + "飜", true
	case wire.HandLimitKazoeYakuman:
		return limitName(play.LimitYakuman), true
	}

	for limit := play.LimitMangan; limit <= play.LimitYakuman; limit++ {
		if limit.String() == hand.limit {
			return limitName(limit), true
		}
	}

	return "", false
}

func limitName(limit play.Limit) string {
	switch limit {
	case play.LimitMangan:
		return "満貫"
	case play.LimitHaneman:
		return "跳満"
	case play.LimitBaiman:
		return "倍満"
	case play.LimitSanbaiman:
		return "三倍満"
	case play.LimitYakuman:
		return "役満"
	}

	return ""
}

func (c *jsonConverter) exhaustiveDrawName(event wire.Map) string {
	if len(c.optionalInts(event, wire.KeyQualifyingSeats)) > 0 {
		return nagashiManganName
	}

	switch len(c.r.ints(event, wire.KeyTenpaiSeats)) {
	case c.table.SeatCount():
		return allTenpaiName
	case 0:
		return allNotenName
	}

	return exhaustiveDrawName
}

func abortName(reason wire.AbortReason) (string, bool) {
	switch reason {
	case wire.AbortNineTerminals:
		return "九種九牌", true
	case wire.AbortFourRiichi:
		return "四家立直", true
	case wire.AbortTripleRon:
		return "三家和了", true
	case wire.AbortFourKans:
		return "四槓散了", true
	case wire.AbortFourWinds:
		return "四風連打", true
	}

	return "", false
}

func (c *jsonConverter) drawResult(name string, event wire.Map) []any {
	deltas := c.pointDeltas(event)
	if !slices.ContainsFunc(deltas[:], func(delta int) bool { return delta != 0 }) {
		return []any{name}
	}

	return []any{name, deltas}
}
