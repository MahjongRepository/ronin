package score

import (
	"math/bits"
	"slices"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine/internal/hand"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
)

const (
	valuedKinds      = 5
	singleYakumanHan = 13
	sanankouTriplets = 3
	suuankouTriplets = 4
	sankantsuKans    = 3
	suukantsuKans    = 4
)

// Yaku is a yaku a hand scored, with the han it scored.
type Yaku struct {
	ID  play.YakuID
	Han int
}

type yakuInput struct {
	counts    [tile.KindCount]uint8
	kinds     uint64
	win       tile.Kind
	hasMelds  bool
	open      bool
	situation Situation
	rules     Rules
}

type yakuList struct {
	ids [play.YakuCount]play.YakuID
	len int
	han int
}

func (l *yakuList) all() []play.YakuID {
	return l.ids[:l.len]
}

func (l *yakuList) push(id play.YakuID, han int) {
	l.ids[l.len] = id
	l.len++
	l.han += han
}

func (in *yakuInput) han(id play.YakuID) (int, bool) {
	if id == play.YakuTanyao && in.open && !in.rules.OpenTanyao {
		return 0, false
	}

	hanOpen, hasOpen := id.HanOpen()
	switch {
	case in.open && !hasOpen:
		return 0, false
	case !in.rules.DoubleYakuman && id.IsDoubleYakuman():
		return singleYakumanHan, true
	case in.open:
		return hanOpen, true
	default:
		return id.HanClosed(), true
	}
}

func (in *yakuInput) add(list *yakuList, id play.YakuID) {
	if han, ok := in.han(id); ok {
		list.push(id, han)
	}
}

func (in *yakuInput) onlyYakuman(list yakuList) yakuList {
	var yakuman yakuList
	for _, id := range list.all() {
		if id.IsYakuman() {
			in.add(&yakuman, id)
		}
	}

	return yakuman
}

func (in *yakuInput) scoredByID(list yakuList) []Yaku {
	slices.Sort(list.all())
	yaku := make([]Yaku, list.len)
	for i, id := range list.all() {
		han, _ := in.han(id)
		yaku[i] = Yaku{ID: id, Han: han}
	}

	return yaku
}

func (in *yakuInput) evaluate(reading *hand.Reading, winBlock hand.WinBlock) yakuList {
	var list yakuList
	in.addWinConditionYaku(&list, reading, winBlock)
	in.addSuitAndTerminalYaku(&list)
	if reading.Sequences != 0 {
		in.addChiYaku(&list, reading)
	}

	if reading.Triplets != 0 {
		in.addPonYaku(&list, reading, winBlock)
	}

	return list
}

func (in *yakuInput) evaluateKokushi() yakuList {
	kokushi := play.YakuKokushiMusou
	if in.winTileCount() == 2 {
		kokushi = play.YakuDaburuKokushiMusou
	}

	var list yakuList
	in.add(&list, kokushi)
	in.addFirstTurnYaku(&list)
	return list
}

func (in *yakuInput) valuedKinds() [valuedKinds]tile.Kind {
	return [valuedKinds]tile.Kind{
		tile.KindHaku, tile.KindHatsu, tile.KindChun, in.situation.SeatWind.Kind(), in.situation.RoundWind.Kind(),
	}
}

func (in *yakuInput) winTileCount() int {
	return int(in.counts[in.win])
}

func (in *yakuInput) hasHonors() bool {
	return in.kinds&tile.HonorMask != 0
}

func (in *yakuInput) suitCount() int {
	suits := 0
	for _, mask := range tile.SuitMasks() {
		if in.kinds&mask != 0 {
			suits++
		}
	}

	return suits
}

func (in *yakuInput) isChinitsu() bool {
	return in.suitCount() == 1 && !in.hasHonors()
}

func (in *yakuInput) isHonitsu() bool {
	return in.suitCount() == 1 && in.hasHonors()
}

func (in *yakuInput) isPinfu(reading *hand.Reading, winBlock hand.WinBlock) bool {
	set, isSet := winBlock.Set()
	if reading.SevenPairs || !isSet || set.Shape != hand.Sequence {
		return false
	}

	_, hasPairFu := valuedPairFu(reading.Pair, in.valuedKinds(), in.rules.FuForDoubleWindPair)
	_, hasWaitFu := chiWaitFu(set.Kind, in.win)
	hasTsumoFu := in.situation.Win.IsTsumo() && in.rules.FuForPinfuTsumo
	return reading.Triplets == 0 && !hasPairFu && !hasWaitFu && !hasTsumoFu
}

func (in *yakuInput) addWinConditionYaku(list *yakuList, reading *hand.Reading, winBlock hand.WinBlock) {
	situation := in.situation
	if situation.Win.IsTsumo() {
		in.add(list, play.YakuTsumo)
	}

	if in.isPinfu(reading, winBlock) {
		in.add(list, play.YakuPinfu)
	}

	if reading.SevenPairs {
		in.add(list, play.YakuChiitoitsu)
	}

	if isTanyao(in.kinds) {
		in.add(list, play.YakuTanyao)
	}

	if riichi := situation.Riichi; riichi.OK {
		in.addRiichiYaku(list, riichi.Value)
	}

	switch situation.Win {
	case WinRon, WinTsumo:
	case WinRinshan:
		in.add(list, play.YakuRinshan)
	case WinChankan:
		in.add(list, play.YakuChankan)
	case WinHaitei:
		in.add(list, play.YakuHaitei)
	case WinHoutei:
		in.add(list, play.YakuHoutei)
	}

	in.addFirstTurnYaku(list)
}

func (in *yakuInput) addRiichiYaku(list *yakuList, riichi play.Riichi) {
	if riichi.Double {
		in.add(list, play.YakuDaburuRiichi)
	} else {
		in.add(list, play.YakuRiichi)
	}

	if riichi.Ippatsu {
		in.add(list, play.YakuIppatsu)
	}
}

func (in *yakuInput) addFirstTurnYaku(list *yakuList) {
	situation := in.situation
	switch {
	case !situation.FirstTurn || !situation.Win.IsTsumo():
		return
	case situation.IsDealer():
		in.add(list, play.YakuTenhou)
	default:
		in.add(list, play.YakuChiihou)
	}
}

func (in *yakuInput) addSuitAndTerminalYaku(list *yakuList) {
	switch {
	case in.isChinitsu():
		in.add(list, play.YakuChinitsu)
	case in.isHonitsu():
		in.add(list, play.YakuHonitsu)
	}

	if isTsuuiisou(in.kinds) {
		in.add(list, play.YakuTsuuiisou)
	}

	if isHonroutou(in.kinds) {
		in.add(list, play.YakuHonroutou)
	}

	if isChinroutou(in.kinds) {
		in.add(list, play.YakuChinroutou)
	}

	if isRyuuiisou(in.kinds) {
		in.add(list, play.YakuRyuuiisou)
	}

	if in.hasMelds || !in.isChinitsu() || !hasChuurenPoutouRanks(in.counts) {
		return
	}

	if count := in.winTileCount(); count == 2 || count == 4 {
		in.add(list, play.YakuDaburuChuurenPoutou)
	} else {
		in.add(list, play.YakuChuurenPoutou)
	}
}

func (in *yakuInput) addChiYaku(list *yakuList, reading *hand.Reading) {
	switch {
	case isChantaShape(reading) && in.hasHonors():
		in.add(list, play.YakuChantai)
	case isChantaShape(reading):
		in.add(list, play.YakuJunchan)
	}

	if isIttsu(reading.Sequences) {
		in.add(list, play.YakuIttsu)
	}

	switch reading.IdenticalSequencePairs {
	case 0:
	case 1:
		in.add(list, play.YakuIipeikou)
	default:
		in.add(list, play.YakuRyanpeikou)
	}

	if isSanshoku(reading.Sequences) {
		in.add(list, play.YakuSanshoku)
	}
}

func (in *yakuInput) addPonYaku(list *yakuList, reading *hand.Reading, winBlock hand.WinBlock) {
	closedTriplets := countClosedTriplets(reading, winBlock, in.situation.Win.IsTsumo())
	kans := bits.OnesCount64(reading.Kans)

	if isToitoi(reading.Triplets) {
		in.add(list, play.YakuToitoi)
	}

	if closedTriplets == sanankouTriplets {
		in.add(list, play.YakuSanankou)
	}

	if isSanshokuDoukou(reading.Triplets) {
		in.add(list, play.YakuSanshokuDoukou)
	}

	if in.hasHonors() {
		in.addHonorYaku(list)
	}

	if closedTriplets == suuankouTriplets {
		if _, isSet := winBlock.Set(); isSet {
			in.add(list, play.YakuSuuankou)
		} else {
			in.add(list, play.YakuSuuankouTanki)
		}
	}

	switch kans {
	case sankantsuKans:
		in.add(list, play.YakuSankantsu)
	case suukantsuKans:
		in.add(list, play.YakuSuukantsu)
	}
}

func (in *yakuInput) addHonorYaku(list *yakuList) {
	if isShousangen(in.counts) {
		in.add(list, play.YakuShousangen)
	}

	if hasHonorSet(in.counts, tile.KindHaku) {
		in.add(list, play.YakuHaku)
	}

	if hasHonorSet(in.counts, tile.KindHatsu) {
		in.add(list, play.YakuHatsu)
	}

	if hasHonorSet(in.counts, tile.KindChun) {
		in.add(list, play.YakuChun)
	}

	for _, seat := range seatWindYaku {
		if isSeatWind(in.counts, seat.wind, in.situation.SeatWind) {
			in.add(list, seat.yaku)
		}
	}

	for _, round := range roundWindYaku {
		if isRoundWind(in.counts, round.wind, in.situation.RoundWind) {
			in.add(list, round.yaku)
		}
	}

	if isDaisangen(in.counts) {
		in.add(list, play.YakuDaisangen)
	}

	if isShousuushii(in.counts) {
		in.add(list, play.YakuShousuushii)
	}

	if isDaisuushii(in.counts) {
		in.add(list, play.YakuDaisuushii)
	}
}
