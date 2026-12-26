package stats

import (
	"fmt"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
	"github.com/MahjongRepository/ronin/backend/game/internal/wire"
	"github.com/MahjongRepository/ronin/backend/internal/achievements"
)

var limitSlots = map[string][]achievements.Slot{
	play.LimitMangan.String():    {achievements.SlotMangan},
	play.LimitHaneman.String():   {achievements.SlotHaneman},
	play.LimitBaiman.String():    {achievements.SlotBaiman},
	play.LimitSanbaiman.String(): {achievements.SlotSanbaiman},
	play.LimitYakuman.String():   {achievements.SlotYakumanHands},
	wire.HandLimitKazoeYakuman:   {achievements.SlotYakumanHands, achievements.SlotKazoeYakuman},
}

var yakuSlots = map[play.YakuID][]achievements.Slot{
	play.YakuTsumo:               {achievements.SlotMenzenTsumo},
	play.YakuRiichi:              {achievements.SlotRiichi},
	play.YakuIppatsu:             {achievements.SlotIppatsu},
	play.YakuChankan:             {achievements.SlotChankan},
	play.YakuRinshan:             {achievements.SlotRinshan},
	play.YakuHaitei:              {achievements.SlotHaitei},
	play.YakuHoutei:              {achievements.SlotHoutei},
	play.YakuDaburuRiichi:        {achievements.SlotDoubleRiichi},
	play.YakuPinfu:               {achievements.SlotPinfu},
	play.YakuTanyao:              {achievements.SlotTanyao},
	play.YakuIipeikou:            {achievements.SlotIipeikou},
	play.YakuHaku:                {achievements.SlotHaku},
	play.YakuHatsu:               {achievements.SlotHatsu},
	play.YakuChun:                {achievements.SlotChun},
	play.YakuSeatWindEast:        {achievements.SlotEastHand, achievements.SlotAnySeatWind},
	play.YakuSeatWindSouth:       {achievements.SlotSouthHand, achievements.SlotAnySeatWind},
	play.YakuSeatWindWest:        {achievements.SlotWestHand, achievements.SlotAnySeatWind},
	play.YakuSeatWindNorth:       {achievements.SlotNorthHand, achievements.SlotAnySeatWind},
	play.YakuRoundWindEast:       {achievements.SlotEastHand, achievements.SlotAnyRoundWind},
	play.YakuRoundWindSouth:      {achievements.SlotSouthHand, achievements.SlotAnyRoundWind},
	play.YakuRoundWindWest:       {achievements.SlotWestHand, achievements.SlotAnyRoundWind},
	play.YakuRoundWindNorth:      {achievements.SlotAnyRoundWind},
	play.YakuSanshoku:            {achievements.SlotSanshokuDoujun},
	play.YakuIttsu:               {achievements.SlotIttsu},
	play.YakuChantai:             {achievements.SlotChanta},
	play.YakuHonroutou:           {achievements.SlotHonroutou},
	play.YakuToitoi:              {achievements.SlotToitoi},
	play.YakuSanankou:            {achievements.SlotSanankou},
	play.YakuSankantsu:           {achievements.SlotSankantsu},
	play.YakuSanshokuDoukou:      {achievements.SlotSanshokuDoukou},
	play.YakuChiitoitsu:          {achievements.SlotChiitoitsu},
	play.YakuShousangen:          {achievements.SlotShousangen},
	play.YakuHonitsu:             {achievements.SlotHonitsu},
	play.YakuJunchan:             {achievements.SlotJunchan},
	play.YakuRyanpeikou:          {achievements.SlotRyanpeikou},
	play.YakuChinitsu:            {achievements.SlotChinitsu},
	play.YakuKokushiMusou:        {achievements.SlotKokushi},
	play.YakuChuurenPoutou:       {achievements.SlotChuuren},
	play.YakuSuuankou:            {achievements.SlotSuuankou},
	play.YakuDaisangen:           {achievements.SlotDaisangen},
	play.YakuShousuushii:         {achievements.SlotShousuushii},
	play.YakuRyuuiisou:           {achievements.SlotRyuuiisou},
	play.YakuSuukantsu:           {achievements.SlotSuukantsu},
	play.YakuTsuuiisou:           {achievements.SlotTsuuiisou},
	play.YakuChinroutou:          {achievements.SlotChinroutou},
	play.YakuDaisuushii:          {achievements.SlotDaisuushii},
	play.YakuDaburuKokushiMusou:  {achievements.SlotKokushiThirteenWait},
	play.YakuSuuankouTanki:       {achievements.SlotSuuankouTanki},
	play.YakuDaburuChuurenPoutou: {achievements.SlotJunseiChuuren},
	play.YakuTenhou:              {achievements.SlotTenhou},
	play.YakuChiihou:             {achievements.SlotChiihou},
	wire.YakuIDDora:              {achievements.SlotDora},
	wire.YakuIDAkaDora:           {achievements.SlotAkaDora},
	wire.YakuIDUraDora:           {achievements.SlotUraDora},
	wire.YakuIDNorthDora:         {achievements.SlotNorthDora},
}

type achievementReader struct {
	folder
	games       []achievements.Game
	firstDealer int
	isHanchan   bool
	hasDealtIn  [tile.MaxSeats]bool
}

func ReadAchievements(records []wire.Map) ([]achievements.Game, error) {
	r := achievementReader{}
	for i, record := range records {
		r.read(record)
		if r.err != nil {
			return nil, fmt.Errorf("replay event %d: %w", i, r.err)
		}
	}

	switch {
	case !r.started:
		return nil, ErrNoGameStart
	case !r.ended:
		return nil, ErrNoGameEnd
	}

	return r.games, nil
}

func (r *achievementReader) read(record wire.Map) {
	code := wire.EventType(r.int(record, wire.KeyEventType))
	if !r.started && code != wire.EventGameStarted {
		r.fail(ErrNoGameStart)
		return
	}

	switch code {
	case wire.EventGameStarted:
		r.readGameStart(record)
	case wire.EventRoundStarted:
		r.round = round{}
	case wire.EventRiichiDeclared:
		r.round.riichi[r.seat(record, wire.KeySeat)] = true
	case wire.EventMeld:
		r.readMeld(record)
	case wire.EventRoundEnd:
		r.readRoundEnd(record)
	case wire.EventGameEnd:
		r.readGameEnd(record)
	case wire.EventDraw, wire.EventDiscard, wire.EventNuki, wire.EventCallPrompt, wire.EventDoraRevealed, wire.EventError, wire.EventFuriten,
		wire.EventTurn, wire.EventDrawNotice, wire.EventPaoAssigned, wire.EventSeatControl:
	}
}

func (r *achievementReader) readGameStart(record wire.Map) {
	r.gameStarted(record)
	r.firstDealer = r.seat(record, wire.KeyDealer)

	r.isHanchan = wire.GameType(r.int(record, wire.KeyGameType)) != wire.GameTonpusen

	length := achievements.SlotTonpuuGames
	if r.isHanchan {
		length = achievements.SlotHanchanGames
	}

	r.games = make([]achievements.Game, len(r.game.Seats))
	for s := range r.games {
		r.games[s].Sanma = len(r.games) == tile.ThreePlayer.SeatCount()
		r.games[s].Counts[length]++
	}
}

func (r *achievementReader) readMeld(record wire.Map) {
	meld, err := wire.UnpackMeld(r.int(record, wire.KeyPackedMeld))
	if err != nil {
		r.fail(err)
		return
	}

	if meld.Called.OK {
		r.round.called[r.seatOf(meld.Caller.Index(), wire.KeyPackedMeld)] = true
	}
}

func (r *achievementReader) readRoundEnd(record wire.Map) {
	switch wire.ResultType(r.int(record, wire.KeyResultType)) {
	case wire.ResultTsumo:
		r.readWin(record, achievements.SlotTsumo)
	case wire.ResultRon:
		r.readRon(record)
	case wire.ResultExhaustiveDraw:
		if _, isNagashi := record.Get(wire.KeyQualifyingSeats); !isNagashi {
			return
		}

		for _, n := range r.ints(record, wire.KeyQualifyingSeats) {
			r.games[r.seatOf(n, wire.KeyQualifyingSeats)].Counts[achievements.SlotNagashiMangan]++
		}
	case wire.ResultAbortiveDraw:
	}
}

func (r *achievementReader) readRon(record wire.Map) {
	loser := r.seat(record, wire.KeyLoserSeat)
	r.hasDealtIn[loser] = true

	for _, win := range r.objects(record, wire.KeyWinners) {
		r.readWin(win, achievements.SlotRon)

		switch r.str(r.object(win, wire.KeyHandResult), wire.KeyHandLimit) {
		case play.LimitYakuman.String(), wire.HandLimitKazoeYakuman:
			r.games[loser].Counts[achievements.SlotYakumanDealIns]++
		}
	}
}

func (r *achievementReader) readWin(win wire.Map, kind achievements.Slot) {
	winner := r.seat(win, wire.KeyWinnerSeat)
	hand := r.object(win, wire.KeyHandResult)
	slots := map[achievements.Slot]bool{
		kind:                     true,
		achievements.SlotDamaten: !r.round.riichi[winner] && !r.round.called[winner],
	}
	for _, slot := range limitSlots[r.str(hand, wire.KeyHandLimit)] {
		slots[slot] = true
	}

	for _, yaku := range r.objects(hand, wire.KeyYaku) {
		for _, slot := range yakuSlots[play.YakuID(r.int(yaku, wire.KeyYakuID))] {
			slots[slot] = true
		}
	}

	for slot, isScored := range slots {
		if isScored {
			r.games[winner].Counts[slot]++
		}
	}
}

func (r *achievementReader) readGameEnd(record wire.Map) {
	standings := r.objects(record, wire.KeyStandings)
	r.bySeat(standings, wire.KeyStandings)
	seats := len(r.games)
	for i, standing := range standings {
		s := r.seat(standing, wire.KeySeat)
		game := &r.games[s]
		game.Place = r.place(standing, i)
		if game.Place == 1 {
			startingSeat := (s + seats - r.firstDealer) % seats
			game.Counts[achievements.SlotFirstFromEast+achievements.Slot(startingSeat)]++
		}

		score := r.int(standing, wire.KeyScore)
		game.Score = score * wire.ScoreDivisor
		if score == 0 {
			game.Counts[achievements.SlotFinishedAtZero]++
		}

		if r.isHanchan && !r.hasDealtIn[s] {
			game.Counts[achievements.SlotHanchanWithoutDealIn]++
		}
	}

	r.ended = true
}
