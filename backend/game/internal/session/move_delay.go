package session

import (
	"math"
	"math/rand/v2"
	"slices"
	"time"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
)

// MovePace is the kind of a thinking bot's move, which sets how long a human would think over it.
type MovePace uint8

const (
	PacePass MovePace = iota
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

	shortTurn        = 3 * time.Second
	regularTurnScale = 0.85
	shortTurnScale   = 0.665
	turboTurnScale   = 0.45

	afterDiscardLands = 210 * time.Millisecond
)

type thinkingTime struct {
	shortest, median, longest time.Duration
	turboHold                 time.Duration
}

// RandomMoveDelay returns how long a thinking bot's move of this pace takes once it is asked, in a game
// with this base turn time. It is safe for concurrent use and independent of every game's seed.
func RandomMoveDelay(pace MovePace, baseTurn time.Duration) time.Duration {
	if baseTurn > shortTurn {
		return regularThinkingOf(pace).draw()
	}

	thinking := thinkingOf(pace)
	drawn := thinking.draw()

	switch {
	case pace == PacePass, pace == PaceRiichiTsumogiri:
		return drawn
	case baseTurn <= turboBaseTurn:
		return scaled(drawn, turboTurnScale) + thinking.turboHold
	}

	return max(scaled(drawn, shortTurnScale), afterDiscardLands)
}

// draw returns a log-normal time around the median, drawn again while it is out of the range, so
// none piles up at a bound.
func (t thinkingTime) draw() time.Duration {
	for {
		drawn := scaled(t.median, math.Exp(thinkingSpread*rand.NormFloat64()))
		if t.shortest <= drawn && drawn <= t.longest {
			return drawn
		}
	}
}

func scaled(d time.Duration, by float64) time.Duration {
	return time.Duration(float64(d) * by)
}

func span(shortest, median, longest, turboHold int) thinkingTime {
	return thinkingTime{
		shortest:  time.Duration(shortest) * time.Millisecond,
		median:    time.Duration(median) * time.Millisecond,
		longest:   time.Duration(longest) * time.Millisecond,
		turboHold: time.Duration(turboHold) * time.Millisecond,
	}
}

func regularThinkingOf(pace MovePace) thinkingTime {
	if pace == PaceRiichiTsumogiri {
		return span(875, 900, 928, 0)
	}

	if pace == PaceTsumogiri {
		return span(500, 900, 1700, 0)
	}

	thinking := thinkingOf(pace)

	return thinkingTime{
		shortest: scaled(thinking.shortest, regularTurnScale),
		median:   scaled(thinking.median, regularTurnScale),
		longest:  scaled(thinking.longest, regularTurnScale),
	}
}

func thinkingOf(pace MovePace) thinkingTime {
	switch pace {
	case PacePass:
	case PaceCall:
		return span(850, 1530, 2975, 200)
	case PaceRon:
		return span(425, 765, 1530, 200)
	case PaceTsumo:
		return span(290, 470, 1230, 100)
	case PaceRiichiTsumogiri:
		return span(283, 291, 300, 0)
	case PaceTsumogiri:
		return span(500, 850, 1700, 0)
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

func movePaceOf(record play.SeatRecord, decision play.Decision, action play.Action) MovePace {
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

func turnPaceOf(record play.SeatRecord, decision play.Decision, action play.Action) MovePace {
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
