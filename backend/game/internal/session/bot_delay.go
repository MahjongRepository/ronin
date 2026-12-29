package session

import (
	"math"
	"math/rand/v2"
	"slices"
	"time"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
)

// BotPace is the kind of a server-run bot's move, which sets how long a human would think over it.
type BotPace uint8

const (
	PacePass BotPace = iota
	PaceCall
	PaceRon
	PaceTsumo
	PaceRiichiTsumogiri
	PaceTsumogiri
	PaceDiscard
	PaceCallDiscard
	PaceHardDiscard
	PaceFirstDiscard
)

const (
	thinkingSpread = 0.4

	shortTurn      = 3 * time.Second
	shortTurnScale = 0.7
	turboTurnScale = 0.45
)

type thinkingTime struct {
	shortest, median, longest time.Duration
	turboHold                 time.Duration
}

// RandomBotDelay returns how long a bot's move of this pace takes from the opening of its decision, in a
// game with this base turn time. It is safe for concurrent use and independent of every game's seed.
func RandomBotDelay(pace BotPace, baseTurn time.Duration) time.Duration {
	thinking := thinkingOf(pace)
	drawn := thinking.draw(rand.NormFloat64)

	switch {
	case baseTurn <= turboBaseTurn:
		return scaled(drawn, turboTurnScale) + thinking.turboHold
	case baseTurn <= shortTurn:
		return scaled(drawn, shortTurnScale)
	}

	return drawn
}

// draw returns a log-normal time around the median, drawn again while it is out of the range, so
// none piles up at a bound.
func (t thinkingTime) draw(normal func() float64) time.Duration {
	for {
		drawn := scaled(t.median, math.Exp(thinkingSpread*normal()))
		if t.shortest <= drawn && drawn <= t.longest {
			return drawn
		}
	}
}

func scaled(d time.Duration, by float64) time.Duration {
	return time.Duration(float64(d) * by)
}

// thinkingOf holds passes at zero: the bots are asked one at a time, so their passes would add up.
func thinkingOf(pace BotPace) thinkingTime {
	span := func(shortest, median, longest, turboHold int) thinkingTime {
		return thinkingTime{
			shortest:  time.Duration(shortest) * time.Millisecond,
			median:    time.Duration(median) * time.Millisecond,
			longest:   time.Duration(longest) * time.Millisecond,
			turboHold: time.Duration(turboHold) * time.Millisecond,
		}
	}

	switch pace {
	case PacePass:
	case PaceCall:
		return span(850, 1530, 2975, 200)
	case PaceRon:
		return span(425, 765, 1530, 200)
	case PaceTsumo:
		return span(170, 470, 1230, 0)
	case PaceRiichiTsumogiri:
		return span(283, 291, 300, 0)
	case PaceTsumogiri:
		return span(340, 850, 1700, 0)
	case PaceDiscard:
		return span(595, 1275, 2975, 0)
	case PaceCallDiscard:
		return span(300, 680, 2380, 100)
	case PaceHardDiscard:
		return span(1020, 2040, 3400, 0)
	case PaceFirstDiscard:
		return span(1275, 2125, 3400, 0)
	}

	return thinkingTime{}
}

func botPaceOf(record play.SeatRecord, decision play.Decision, action play.Action) BotPace {
	switch action.Kind() {
	case play.ActionPass:
		return PacePass
	case play.ActionRon:
		return PaceRon
	case play.ActionTsumo:
		return PaceTsumo
	case play.ActionDiscard, play.ActionRiichi, play.ActionKyuushu, play.ActionPon, play.ActionChi,
		play.ActionKan, play.ActionNuki:
	}

	if action.AnswersCall() {
		return PaceCall
	}

	return turnPaceOf(record, decision, action)
}

func turnPaceOf(record play.SeatRecord, decision play.Decision, action play.Action) BotPace {
	own := record.Players[record.Seat.Index()]
	discards := action.Kind() == play.ActionDiscard
	onlyDiscards := !slices.ContainsFunc(decision.Legal, func(a play.Action) bool { return a.Kind() != play.ActionDiscard })
	draw, afterDraw := decision.Context.(play.TurnAfterDraw)

	switch {
	case discards && afterDraw && own.DeclaredRiichi():
		if onlyDiscards {
			return PaceRiichiTsumogiri
		}

		return PaceDiscard
	case discards && (!afterDraw || draw.Rinshan):
		return PaceCallDiscard
	case record.Header.Dealer == record.Seat && len(own.River) == 0:
		return PaceFirstDiscard
	case onlyDiscards && action == play.DiscardAction(draw.Drawn):
		return PaceTsumogiri
	case facesRiichi(record) || offersRiichi(decision):
		return PaceHardDiscard
	}

	return PaceDiscard
}

func facesRiichi(record play.SeatRecord) bool {
	for i, player := range record.Players {
		if i != record.Seat.Index() && player.DeclaredRiichi() {
			return true
		}
	}

	return false
}

func offersRiichi(decision play.Decision) bool {
	return slices.ContainsFunc(decision.Legal, func(a play.Action) bool { return a.Kind() == play.ActionRiichi })
}
