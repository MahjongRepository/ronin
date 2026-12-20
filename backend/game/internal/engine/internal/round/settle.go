package round

import (
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/internal/hand"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/internal/offer"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/internal/score"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
)

func (r *Round) situation(seat tile.Seat, win score.Win) score.Situation {
	situation := offer.BaseSituation(win, r.seatWind(seat), r.roundWind, r.riichi[seat.Index()])
	firstTurnWin := win.IsTsumo() || win == score.WinRon
	situation.FirstTurn = firstTurnWin && len(r.rivers[seat.Index()]) == 0 && !r.hasAnyCall()
	return situation
}

func (r *Round) uraIndicators(seat tile.Seat) []tile.TileID {
	if !r.InRiichi(seat) {
		return nil
	}

	return r.wall.UraIndicators()
}

func (r *Round) scoring(seat tile.Seat, win score.Win) offer.Scoring {
	return offer.Scoring{
		Ruleset:        r.ruleset,
		Situation:      r.situation(seat, win),
		Melds:          r.seatMelds(seat),
		DoraIndicators: r.wall.DoraIndicators(),
		UraIndicators:  r.uraIndicators(seat),
		NorthsSetAside: int(r.norths[seat.Index()].count),
	}
}

func (r *Round) tsumoWin(seat tile.Seat) (tile.TileID, score.HandValue, bool) {
	held := r.hand(seat)
	last := len(held) - 1
	if seat != r.current || !r.drawn.OK || last < 0 || held[last] != r.drawn.Value ||
		!offer.Completes(held[:last], held[last]) {
		return tile.TileID{}, score.HandValue{}, false
	}

	win := score.WinTsumo
	switch {
	case r.rinshan:
		win = score.WinRinshan
	case r.LiveTiles() == 0:
		win = score.WinHaitei
	}

	value, ok := offer.OfferedValue(held[:last], held[last], r.scoring(seat, win))
	return held[last], value, ok
}

func (r *Round) winResult(
	winner tile.Seat, loser play.Option[tile.Seat], winTile tile.TileID, value score.HandValue,
	honba int, changes [tile.MaxSeats]int,
) play.WinResult {
	concealed := r.Hand(winner)
	if !loser.OK {
		concealed = concealed[:len(concealed)-1]
	}

	yaku := make([]play.YakuID, len(value.Yaku))
	for i, scored := range value.Yaku {
		yaku[i] = scored.ID
	}

	return play.WinResult{
		Winner:        winner,
		Loser:         loser,
		Hand:          concealed,
		Melds:         r.Melds(winner),
		WinTile:       winTile,
		Value:         value.Value,
		Limit:         value.Limit,
		Yaku:          yaku,
		Dora:          value.Dora,
		UraIndicators: r.uraIndicators(winner),
		Pao:           r.pao[winner.Index()],
		HonbaBonus:    honba * r.settings().HonbaValue,
		ScoreChanges:  changes,
	}
}

func (r *Round) tsumoResult(seat tile.Seat, honba, riichiSticks int) (play.WinResult, bool) {
	winTile, value, ok := r.tsumoWin(seat)
	if !ok {
		return play.WinResult{}, false
	}

	changes := offer.TsumoScoreChanges(seat, r.dealer, value.Payment, honba, riichiSticks, r.pao[seat.Index()], r.ruleset)
	return r.winResult(seat, play.Option[tile.Seat]{}, winTile, value, honba, changes), true
}

func (r *Round) rons(winners []tile.Seat, prompt CallPrompt, honba, riichiSticks int) []play.WinResult {
	win := offer.RonWin(prompt.source, r.LiveTiles())
	inRiichi := make([]bool, len(winners))
	for i, winner := range winners {
		inRiichi[i] = r.InRiichi(winner)
	}

	shares := offer.RonStickShares(inRiichi, honba, riichiSticks, r.ruleset)
	wins := make([]play.WinResult, 0, len(winners))
	for i, winner := range winners {
		value := offer.SettledValue(r.hand(winner), prompt.tile, r.scoring(winner, win))
		pao := r.pao[winner.Index()]
		share := shares[i]
		changes := offer.RonScoreChanges(winner, prompt.from, value.Payment, share.Honba, share.RiichiSticks, pao, r.ruleset)
		wins = append(wins, r.winResult(winner, play.Some(prompt.from), prompt.tile, value, share.Honba, changes))
	}

	return wins
}

func (r *Round) exhaustiveDraw() play.RoundResult {
	settings, table := r.settings(), r.table()
	var tenpaiSeats [tile.MaxSeats]bool
	for seat := range table.Seats() {
		tenpaiSeats[seat.Index()] = isKeishikiTenpai(r.hand(seat), r.meldedTiles(seat))
	}

	var nagashi []tile.Seat
	if settings.NagashiMangan {
		nagashi = offer.NagashiSeats(r.rivers, r.meldsBySeat(), table)
	}

	scoreChanges := notenPayments(tenpaiSeats, settings.NotenPaymentTotal, table)
	if len(nagashi) > 0 {
		scoreChanges = r.nagashiPayments(nagashi)
	}

	result := play.ExhaustiveDraw{ScoreChanges: scoreChanges}
	for seat := range table.Seats() {
		if tenpaiSeats[seat.Index()] {
			result.Tenpai = append(result.Tenpai, r.shownHand(seat))
		}
	}

	for _, seat := range nagashi {
		result.Nagashi = append(result.Nagashi, play.NagashiRiver{Seat: seat, River: r.River(seat)})
	}

	return result
}

func (r *Round) shownHand(seat tile.Seat) play.ShownHand {
	return play.ShownHand{Seat: seat, Hand: r.Hand(seat), Melds: r.Melds(seat)}
}

func (r *Round) nagashiPayments(nagashi []tile.Seat) [tile.MaxSeats]int {
	var total [tile.MaxSeats]int
	for _, seat := range nagashi {
		payment := score.NagashiMangan(r.seatWind(seat))
		changes := offer.TsumoScoreChanges(seat, r.dealer, payment, 0, 0, play.Option[tile.Seat]{}, r.ruleset)
		for i, change := range changes {
			total[i] += change
		}
	}

	return total
}

func isKeishikiTenpai(closed, melded []tile.TileID) bool {
	return hand.IsTenpai(countsOf(closed), countsOf(melded))
}

func notenPayments(tenpai [tile.MaxSeats]bool, total int, table tile.Table) [tile.MaxSeats]int {
	tenpaiCount := 0
	for seat := range table.Seats() {
		if tenpai[seat.Index()] {
			tenpaiCount++
		}
	}

	notenCount := table.SeatCount() - tenpaiCount
	if tenpaiCount == 0 || notenCount == 0 {
		return [tile.MaxSeats]int{}
	}

	gain, loss := total/tenpaiCount, total/notenCount
	var payments [tile.MaxSeats]int
	for seat := range table.Seats() {
		payments[seat.Index()] = -loss
		if tenpai[seat.Index()] {
			payments[seat.Index()] = gain
		}
	}

	return payments
}
