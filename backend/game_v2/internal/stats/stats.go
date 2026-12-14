package stats

import (
	"errors"
	"fmt"

	"github.com/MahjongRepository/ronin/backend/game_v2/internal/store"
	"github.com/MahjongRepository/ronin/backend/game_v2/internal/wire"
)

const (
	seatCount    = 4
	endCauseTobi = "tobi"
	noDealer     = -1
)

var (
	ErrNoGameStart = errors.New("replay has no game start")
	ErrNoGameEnd   = errors.New("replay has no game end")
)

type Game struct {
	GameID string
	Seats  [seatCount]store.PlayerStats
}

type round struct {
	riichi   [seatCount]bool
	called   [seatCount]bool
	discards [seatCount]int
}

type folder struct {
	game      Game
	started   bool
	ended     bool
	round     round
	dealer    int
	dealerRun int
	err       error
}

func Fold(records []wire.Map) (Game, error) {
	f := folder{dealer: noDealer}
	for i, record := range records {
		f.fold(record)
		if f.err != nil {
			return Game{}, fmt.Errorf("replay event %d: %w", i, f.err)
		}
	}

	switch {
	case !f.started:
		return Game{}, ErrNoGameStart
	case !f.ended:
		return Game{}, ErrNoGameEnd
	}

	return f.game, nil
}

func (f *folder) fold(record wire.Map) {
	code := wire.EventType(f.int(record, wire.KeyEventType))
	if !f.started && code != wire.EventGameStarted {
		f.fail(ErrNoGameStart)
		return
	}

	switch code {
	case wire.EventGameStarted:
		f.gameStarted(record)
	case wire.EventRoundStarted:
		f.roundStarted(record)
	case wire.EventDiscard:
		f.discarded(record)
	case wire.EventRiichiDeclared:
		f.riichiDeclared(record)
	case wire.EventMeld:
		f.melded(record)
	case wire.EventRoundEnd:
		f.roundEnded(record)
	case wire.EventGameEnd:
		f.gameEnded(record)
	case wire.EventDraw, wire.EventCallPrompt, wire.EventDoraRevealed, wire.EventError, wire.EventFuriten,
		wire.EventTurn, wire.EventDrawNotice, wire.EventPaoAssigned, wire.EventSeatControl:
	}
}

func (f *folder) gameStarted(record wire.Map) {
	gameID, ok := record.Str(wire.KeyGameID)
	if !ok {
		f.fail(fmt.Errorf("field %s is not a string", wire.KeyGameID))
	}

	f.game.GameID = gameID
	f.started = true
}

func (f *folder) roundStarted(record wire.Map) {
	dealer := f.seat(record, wire.KeyDealer)
	f.round = round{}
	for s := range f.game.Seats {
		f.game.Seats[s].Rounds++
	}

	if dealer != f.dealer {
		f.dealer, f.dealerRun = dealer, 0
		return
	}

	f.dealerRun++
	seat := &f.game.Seats[dealer]
	seat.MaxDealerRepeats = max(seat.MaxDealerRepeats, f.dealerRun)
}

func (f *folder) discarded(record wire.Map) {
	move, err := wire.UnpackDiscard(f.int(record, wire.KeyPackedMove))
	if err != nil {
		f.fail(err)
		return
	}

	f.round.discards[move.Seat.Index()]++
}

func (f *folder) riichiDeclared(record wire.Map) {
	s := f.seat(record, wire.KeySeat)
	if f.round.riichi[s] {
		return
	}

	f.round.riichi[s] = true
	f.game.Seats[s].Riichi++
}

func (f *folder) melded(record wire.Map) {
	meld, err := wire.UnpackMeld(f.int(record, wire.KeyPackedMeld))
	if err != nil {
		f.fail(err)
		return
	}

	s := meld.Caller.Index()
	if !meld.Called.OK || meld.Added.OK || f.round.called[s] {
		return
	}

	f.round.called[s] = true
	f.game.Seats[s].Called++
}

func (f *folder) roundEnded(record wire.Map) {
	switch wire.ResultType(f.int(record, wire.KeyResultType)) {
	case wire.ResultTsumo:
		winner := f.seat(record, wire.KeyWinnerSeat)
		f.won(winner, record)
		f.game.Seats[winner].Tsumo++
	case wire.ResultRon:
		f.game.Seats[f.seat(record, wire.KeyLoserSeat)].DealIns++
		for _, win := range f.objects(record, wire.KeyWinners) {
			f.won(f.seat(win, wire.KeyWinnerSeat), win)
		}
	case wire.ResultExhaustiveDraw, wire.ResultAbortiveDraw:
	}
}

func (f *folder) won(s int, win wire.Map) {
	seat := &f.game.Seats[s]
	switch {
	case f.round.riichi[s]:
		seat.WinsRiichi++
	case f.round.called[s]:
		seat.WinsOpen++
	default:
		seat.WinsDama++
	}

	seat.WinTurns += f.round.discards[s] + 1
	hand := f.object(win, wire.KeyHandResult)
	seat.WinPoints += f.int(hand, wire.KeyPoints) * wire.ScoreDivisor
	for _, yaku := range f.objects(hand, wire.KeyYaku) {
		id := f.int(yaku, wire.KeyYakuID)
		if isDoraYaku(id) {
			continue
		}

		if seat.Yaku == nil {
			seat.Yaku = make(map[int]int)
		}

		seat.Yaku[id]++
	}
}

func isDoraYaku(id int) bool {
	return id == wire.YakuIDDora || id == wire.YakuIDAkaDora || id == wire.YakuIDUraDora
}

func (f *folder) gameEnded(record wire.Map) {
	standings := f.objects(record, wire.KeyStandings)
	if len(standings) != seatCount {
		f.fail(fmt.Errorf("the game end lists %d standings, not one per seat", len(standings)))
		return
	}

	cause, _ := record.Str(wire.KeyEndCause)
	var listed [seatCount]bool
	for i, standing := range standings {
		s := f.seat(standing, wire.KeySeat)
		if listed[s] {
			f.fail(fmt.Errorf("the game end lists seat %d twice", s))
			return
		}

		listed[s] = true
		place := i + 1
		if _, ok := standing.Get(wire.KeyPlace); ok {
			place = f.int(standing, wire.KeyPlace)
		}

		if place < 1 || place > seatCount {
			f.fail(fmt.Errorf("seat %d has place %d", s, place))
			return
		}

		seat := &f.game.Seats[s]
		seat.Places[place-1]++
		seat.FinalScoreTenths += f.int(standing, wire.KeyFinalScore)
		if f.int(standing, wire.KeyScore) < 0 {
			seat.Negative++
			if cause == endCauseTobi {
				seat.Tobi++
			}
		}
	}

	f.ended = true
}

func (f *folder) fail(err error) {
	if f.err == nil {
		f.err = err
	}
}

func (f *folder) int(m wire.Map, k wire.Key) int {
	n, ok := m.Int(k)
	if !ok {
		f.fail(fmt.Errorf("field %s is not an integer", k))
	}

	return n
}

func (f *folder) seat(m wire.Map, k wire.Key) int {
	s := f.int(m, k)
	if s < 0 || s >= seatCount {
		f.fail(fmt.Errorf("field %s is not a seat", k))
		return 0
	}

	return s
}

func (f *folder) object(m wire.Map, k wire.Key) wire.Map {
	v, _ := m.Get(k)
	object, ok := v.(wire.Map)
	if !ok {
		f.fail(fmt.Errorf("field %s is not an object", k))
	}

	return object
}

func (f *folder) objects(m wire.Map, k wire.Key) []wire.Map {
	v, _ := m.Get(k)
	items, ok := v.(wire.Array)
	if !ok {
		f.fail(fmt.Errorf("field %s is not an array", k))
		return nil
	}

	objects := make([]wire.Map, 0, len(items))
	for _, item := range items {
		object, isMap := item.(wire.Map)
		if !isMap {
			f.fail(fmt.Errorf("field %s is not an array of objects", k))
			return nil
		}

		objects = append(objects, object)
	}

	return objects
}
