package offer

import (
	"errors"
	"fmt"
	"strconv"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine/internal/hand"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/internal/meld"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/internal/rules"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/internal/score"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
)

// Completes reports whether the concealed tiles with winTile added form a complete hand.
func Completes(concealed []tile.TileID, winTile tile.TileID) bool {
	var joined [tile.MaxConcealedTiles]tile.TileID
	counts, err := tile.KindCounts(append(append(joined[:0], concealed...), winTile))
	return err == nil && hand.IsAgari(counts)
}

// Scoring is what a win is scored from besides the tiles. UraIndicators is empty unless the
// winner is in riichi.
type Scoring struct {
	Ruleset        play.Ruleset
	Situation      score.Situation
	Melds          []play.MeldView
	DoraIndicators []tile.TileID
	UraIndicators  []tile.TileID
	NorthsSetAside int
}

const (
	maxMelds      = 4
	maxIndicators = 5
)

func HandValue(concealed []tile.TileID, winTile tile.TileID, scoring Scoring) (score.HandValue, error) {
	settings := rules.Of(scoring.Ruleset)
	aka := settings.AkaDora
	var meldBuffer [maxMelds]meld.Meld
	melds := meldBuffer[:0]
	for index, view := range scoring.Melds {
		m, ok := meld.FromView(view, aka)
		if !ok {
			return score.HandValue{}, meld.MisfitMeldError{Index: index}
		}

		melds = append(melds, m)
	}

	var concealedBuffer [tile.MaxConcealedTiles]tile.Tile
	var doraBuffer, uraBuffer [maxIndicators]tile.Tile
	h := score.Hand{
		Concealed:      appendTiles(concealedBuffer[:0], concealed, aka),
		WinTile:        winTile.Tile(aka),
		Melds:          melds,
		NorthsSetAside: scoring.NorthsSetAside,
	}
	dora := score.Dora{
		Indicators:    appendTiles(doraBuffer[:0], scoring.DoraIndicators, aka),
		UraIndicators: appendTiles(uraBuffer[:0], scoring.UraIndicators, aka),
	}
	return score.EstimateHandValue(h, scoring.Situation, dora, score.HandRules(settings, scoring.Ruleset.Table()))
}

func OfferedValue(concealed []tile.TileID, winTile tile.TileID, scoring Scoring) (score.HandValue, bool) {
	value, err := HandValue(concealed, winTile, scoring)
	if errors.Is(err, score.NoYakuError{}) {
		return score.HandValue{}, false
	}

	if err != nil {
		panic(play.EngineFaultError{Err: err})
	}

	return value, true
}

// SettledValue returns HandValue's value of a win being settled. It panics with a
// play.EngineFaultError on any scorer error, since the win was offered.
func SettledValue(concealed []tile.TileID, winTile tile.TileID, scoring Scoring) score.HandValue {
	value, err := HandValue(concealed, winTile, scoring)
	if err != nil {
		panic(play.EngineFaultError{Err: err})
	}

	return value
}

type MisfitPaymentError struct {
	Payment play.Payment
}

func (e MisfitPaymentError) Error() string {
	return fmt.Sprintf("the payment %T%+v does not fit the win", e.Payment, e.Payment)
}

func appendTiles(tiles []tile.Tile, ids []tile.TileID, aka tile.AkaDora) []tile.Tile {
	for _, id := range ids {
		tiles = append(tiles, id.Tile(aka))
	}

	return tiles
}

func TsumoScoreChanges(
	winner, dealer tile.Seat, payment play.Payment, honba, riichiSticks int, pao play.Option[tile.Seat],
	ruleset play.Ruleset,
) [tile.MaxSeats]int {
	settings, table := rules.Of(ruleset), ruleset.Table()
	dealerShare, nonDealerShare := tsumoShares(payment, winner == dealer)
	honbaPerPayer := score.HonbaBonus(score.WinTsumo, honba, settings.HonbaValue, table.OpponentCount())
	var changes [tile.MaxSeats]int
	for payer := range table.Seats() {
		if payer == winner {
			continue
		}

		paid := nonDealerShare + honbaPerPayer
		if payer == dealer {
			paid = dealerShare + honbaPerPayer
		}

		charged := payer
		if pao.OK {
			charged = pao.Value
		}

		changes[charged.Index()] -= paid
		changes[winner.Index()] += paid
	}

	changes[winner.Index()] += riichiSticks * settings.RiichiStickValue
	return changes
}

func tsumoShares(payment play.Payment, winnerIsDealer bool) (dealerShare, nonDealerShare int) {
	switch p := payment.(type) {
	case play.TsumoPayment:
		if !winnerIsDealer {
			return p.Dealer, p.NonDealer
		}
	case play.DealerTsumoPayment:
		if winnerIsDealer {
			return p.NonDealer, p.NonDealer
		}
	case play.RonPayment:
	}

	panic(play.EngineFaultError{Err: MisfitPaymentError{Payment: payment}})
}

// StickShare is the honba counters and riichi sticks one ron winner takes from the table.
type StickShare struct {
	Honba        int
	RiichiSticks int
}

// RonStickShares splits the table's honba and riichiSticks among the winners of one discard,
// nearest the discarder first; inRiichi holds whether each winner declared riichi this hand.
func RonStickShares(inRiichi []bool, honba, riichiSticks int, ruleset play.Ruleset) []StickShare {
	shares := make([]StickShare, len(inRiichi))
	if len(shares) == 0 {
		return shares
	}

	if rules.Of(ruleset).MultiRonSticksToNearest {
		shares[0] = StickShare{Honba: honba, RiichiSticks: riichiSticks}
		return shares
	}

	left := riichiSticks
	for i, declared := range inRiichi {
		shares[i].Honba = honba
		if i > 0 && declared {
			shares[i].RiichiSticks = 1
			left--
		}
	}

	shares[0].RiichiSticks = left
	return shares
}

// TooFewRiichiSticksError reports a table holding fewer riichi sticks than the winners in riichi
// put on it.
type TooFewRiichiSticksError struct {
	RiichiSticks  int
	RiichiWinners int
}

func (e TooFewRiichiSticksError) Error() string {
	return "the table holds " + strconv.Itoa(e.RiichiSticks) + " riichi sticks for " + strconv.Itoa(e.RiichiWinners) +
		" winners in riichi"
}

// MisfitWinError reports a win settled as the other kind: a ron, chankan or houtei settled as a
// tsumo, or a tsumo, rinshan or haitei settled as a ron.
type MisfitWinError struct {
	Win score.Win
}

func (e MisfitWinError) Error() string {
	if e.Win.IsTsumo() {
		return "a tsumo win cannot be settled as a ron"
	}

	return "a ron win cannot be settled as a tsumo"
}

func RonScoreChanges(
	winner, discarder tile.Seat, payment play.Payment, honba, riichiSticks int, pao play.Option[tile.Seat],
	ruleset play.Ruleset,
) [tile.MaxSeats]int {
	settings := rules.Of(ruleset)
	ron, ok := payment.(play.RonPayment)
	if !ok {
		panic(play.EngineFaultError{Err: MisfitPaymentError{Payment: payment}})
	}

	handPoints := ron.Discarder
	honbaPoints := score.HonbaBonus(score.WinRon, honba, settings.HonbaValue, ruleset.Table().OpponentCount())

	var changes [tile.MaxSeats]int
	switch {
	case pao.OK && pao.Value != discarder && settings.PaoHonbaFromDiscarder:
		liableHalf := handPoints / 2
		changes[discarder.Index()] = -(handPoints - liableHalf + honbaPoints)
		changes[pao.Value.Index()] = -liableHalf
	case pao.OK && pao.Value != discarder:
		liableHalf := handPoints / 2
		changes[discarder.Index()] = -(handPoints - liableHalf)
		changes[pao.Value.Index()] = -(liableHalf + honbaPoints)
	default:
		changes[discarder.Index()] = -(handPoints + honbaPoints)
	}

	changes[winner.Index()] = handPoints + honbaPoints + riichiSticks*settings.RiichiStickValue
	return changes
}

// RonWin returns how a ron on a call prompt's tile with liveTiles left is won: houtei on the last
// discard, chankan on a kan's tile, else ron.
func RonWin(source play.CallSource, liveTiles int) score.Win {
	if IsHoutei(liveTiles, source) {
		return score.WinHoutei
	}

	switch source {
	case play.SourceAddedKan, play.SourceClosedKan:
		return score.WinChankan
	case play.SourceDiscard, play.SourceNuki:
	}

	return score.WinRon
}

// BaseSituation returns what a win is scored with besides the tiles, with no first turn, honba or
// riichi sticks.
func BaseSituation(win score.Win, seatWind, roundWind tile.Wind, riichi play.Option[play.Riichi]) score.Situation {
	return score.Situation{Win: win, Riichi: riichi, SeatWind: seatWind, RoundWind: roundWind}
}
