package play

import (
	"cmp"
	"slices"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
)

// RoundResult is how a round ended: ExhaustiveDraw, Tsumo, Ron or Abortive.
//
//sumtype:decl
type RoundResult interface {
	isRoundResult()
	TotalScoreChanges() [tile.MaxSeats]int
}

// ExhaustiveDraw is a round whose live wall ran out: each tenpai seat's hand and each nagashi
// mangan seat's river, in seat order, and the payments by seat, nagashi mangan ones in place of
// noten ones.
type ExhaustiveDraw struct {
	Tenpai       []ShownHand
	Nagashi      []NagashiRiver
	ScoreChanges [tile.MaxSeats]int
}

// Tsumo is a round a seat won on its own draw.
type Tsumo struct {
	Win WinResult
}

// Ron is a round one or two seats won on Discarder's tile, the closer after it first; HeadBumped
// declared ron too but lost to them.
type Ron struct {
	Discarder  tile.Seat
	Wins       []WinResult
	HeadBumped []tile.Seat
}

// Abortive is a round aborted with no payments.
type Abortive struct {
	Kind AbortKind
}

func (ExhaustiveDraw) isRoundResult() {}
func (Tsumo) isRoundResult()          {}
func (Ron) isRoundResult()            {}
func (Abortive) isRoundResult()       {}

// TotalScoreChanges returns what the draw moved by seat.
func (r ExhaustiveDraw) TotalScoreChanges() [tile.MaxSeats]int {
	return r.ScoreChanges
}

// TotalScoreChanges returns what the win moved by seat.
func (r Tsumo) TotalScoreChanges() [tile.MaxSeats]int {
	return r.Win.ScoreChanges
}

// TotalScoreChanges returns what the round moved by seat, every win of a double ron together.
func (r Ron) TotalScoreChanges() [tile.MaxSeats]int {
	var total [tile.MaxSeats]int
	for _, win := range r.Wins {
		for seat, change := range win.ScoreChanges {
			total[seat] += change
		}
	}

	return total
}

// TotalScoreChanges returns nothing moved: an aborted round pays nobody.
func (Abortive) TotalScoreChanges() [tile.MaxSeats]int {
	return [tile.MaxSeats]int{}
}

// AbortKind is why a round was aborted, and the seats that caused it: KyuushuKyuuhai, FourWinds,
// FourRiichi, FourKans or TripleRon.
//
//sumtype:decl
type AbortKind interface {
	isAbortKind()
}

// KyuushuKyuuhai is Seat showing nine kinds of terminals and honors on its first uninterrupted
// turn; Hand is its whole hand of 14 tiles, in hand order.
type KyuushuKyuuhai struct {
	Seat tile.Seat
	Hand []tile.TileID
}

// FourWinds is the first four discards being the same wind.
type FourWinds struct{}

// FourRiichi is every seat declaring riichi; Hands are their hands, in seat order.
type FourRiichi struct {
	Hands []ShownHand
}

// FourKans is the fourth kan of the round, not all by one seat, whose replacement discard passed.
type FourKans struct{}

// TripleRon is three seats declaring ron on Discarder's Tile. Hands are the declaring seats'
// hands in caller order, the closest after the discarder first, without the ron tile; RobbedKan
// is the kan the rons robbed, absent for rons on a discard.
type TripleRon struct {
	Discarder tile.Seat
	Tile      tile.TileID
	Hands     []ShownHand
	RobbedKan Option[KanKind]
}

func (KyuushuKyuuhai) isAbortKind() {}
func (FourWinds) isAbortKind()      {}
func (FourRiichi) isAbortKind()     {}
func (FourKans) isAbortKind()       {}
func (TripleRon) isAbortKind()      {}

// ShownHand is a seat's hand shown when the round ends: a tenpai hand at an exhaustive draw, the
// riichi hands at four riichi and the declarers' hands at a triple ron. Hand holds the concealed
// tiles in hand order, Melds the declared melds in call order.
type ShownHand struct {
	Seat  tile.Seat
	Hand  []tile.TileID
	Melds []MeldView
}

// NagashiRiver is the river that earned a seat its nagashi mangan, every discard as it fell.
type NagashiRiver struct {
	Seat  tile.Seat
	River []RiverTile
}

// WinResult is one seat's win and what it was paid. Loser is absent on a tsumo; Hand excludes the
// winning tile; Yaku is sorted by yaku id and leaves the dora to Dora; Pao is the seat liable for
// the yakuman; HonbaBonus is what the honba counters added to the win, all payers together, and is
// part of ScoreChanges.
type WinResult struct {
	Winner        tile.Seat
	Loser         Option[tile.Seat]
	Hand          []tile.TileID
	Melds         []MeldView
	WinTile       tile.TileID
	Value         Value
	Limit         Option[Limit]
	Yaku          []YakuID
	Dora          DoraCount
	UraIndicators []tile.TileID
	Pao           Option[tile.Seat]
	HonbaBonus    int
	ScoreChanges  [tile.MaxSeats]int
}

// GameEndCause is the rule that ended a game.
type GameEndCause uint8

const (
	EndTobi GameEndCause = iota
	EndLength
	EndTargetReached
	EndExtensionLimit
	EndFixedWallsDealt
)

// Standings are the end of a game: the final scores by seat with the leftover riichi sticks added
// to first place, places 1 to 4, and the uma- and oka-adjusted points by seat in tenths of a point,
// summing to 0. Tied seats share the higher place where the ruleset splits ties, as 1, 1, 3, 4;
// otherwise the seat nearer after the first dealer takes it.
type Standings struct {
	Cause      GameEndCause
	Scores     [tile.MaxSeats]int
	Placements [tile.MaxSeats]int
	Points     [tile.MaxSeats]int
}

// Ranked returns the seats from first place to fourth; seats sharing a place go by score, then from
// firstDealer on, as the leftover riichi sticks' remainder went.
func (s Standings) Ranked(firstDealer tile.Seat, table tile.Table) []tile.Seat {
	return s.appendRanked(make([]tile.Seat, 0, tile.MaxSeats), firstDealer, table)
}

func (s Standings) appendRanked(ranked []tile.Seat, firstDealer tile.Seat, table tile.Table) []tile.Seat {
	ranked = slices.AppendSeq(ranked, table.Seats())
	slices.SortFunc(ranked, func(a, b tile.Seat) int {
		return cmp.Or(
			cmp.Compare(s.Placements[a.Index()], s.Placements[b.Index()]),
			cmp.Compare(s.Scores[b.Index()], s.Scores[a.Index()]),
			cmp.Compare(table.Distance(a, firstDealer), table.Distance(b, firstDealer)),
		)
	})
	return ranked
}
