package stats

import (
	"errors"
	"fmt"
	"slices"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
	"github.com/MahjongRepository/ronin/backend/game/internal/wire"
	"github.com/MahjongRepository/ronin/backend/internal/playerstats"
)

const (
	endCauseTobi = "tobi"
	noDealer     = -1
)

var (
	ErrNoGameStart = errors.New("replay has no game start")
	ErrNoGameEnd   = errors.New("replay has no game end")
)

type Game struct {
	GameID string
	Seats  []playerstats.Stats
}

type round struct {
	riichi       [tile.MaxSeats]bool
	chased       [tile.MaxSeats]bool
	called       [tile.MaxSeats]bool
	discards     [tile.MaxSeats]int
	hands        [tile.MaxSeats][]tile.TileID
	closedKans   [tile.MaxSeats][]tile.TileID
	discardKinds [tile.MaxSeats]tile.Kinds
}

type folder struct {
	game        Game
	started     bool
	ended       bool
	round       round
	roundIndex  int
	dealer      int
	dealerRun   int
	startScores [tile.MaxSeats]int
	scoresKept  bool
	err         error
}

func Fold(records []wire.Map) (Game, error) {
	f := folder{roundIndex: -1, dealer: noDealer}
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
	case wire.EventDraw:
		f.drew(record)
	case wire.EventDiscard:
		f.discarded(record)
	case wire.EventRiichiDeclared:
		f.riichiDeclared(record)
	case wire.EventMeld:
		f.melded(record)
	case wire.EventNuki:
		f.setNorthAside(record)
	case wire.EventRoundEnd:
		f.roundEnded(record)
	case wire.EventGameEnd:
		f.gameEnded(record)
	case wire.EventCallPrompt, wire.EventDoraRevealed, wire.EventError, wire.EventFuriten,
		wire.EventTurn, wire.EventDrawNotice, wire.EventPaoAssigned, wire.EventSeatControl:
	}
}

func (f *folder) gameStarted(record wire.Map) {
	f.game.GameID = f.str(record, wire.KeyGameID)
	f.started = true

	seats := len(f.objects(record, wire.KeyPlayers))
	if seats != tile.FourPlayer.SeatCount() && seats != tile.ThreePlayer.SeatCount() {
		f.fail(fmt.Errorf("the game start lists %d players, as no table seats", seats))
		return
	}

	f.game.Seats = make([]playerstats.Stats, seats)
}

func (f *folder) roundStarted(record wire.Map) {
	dealer := f.seat(record, wire.KeyDealer)
	players := f.bySeat(f.objects(record, wire.KeyPlayers), wire.KeyPlayers)
	f.round = round{}
	f.roundIndex++
	for s := range f.game.Seats {
		f.game.Seats[s].Rounds++
	}

	for s, player := range players {
		f.round.hands[s] = f.tileIDs(f.ints(player, wire.KeyTiles), wire.KeyTiles)
	}

	f.game.Seats[dealer].DealerRounds++
	if !f.scoresKept {
		for s, player := range players {
			f.startScores[s] = f.int(player, wire.KeyScore)
		}

		f.scoresKept = true
	}

	if dealer != f.dealer {
		f.dealer, f.dealerRun = dealer, 0
		return
	}

	f.dealerRun++
	seat := &f.game.Seats[dealer]
	seat.MaxDealerRepeats = max(seat.MaxDealerRepeats, f.dealerRun)
}

func (f *folder) drew(record wire.Map) {
	seat, drawn, err := wire.UnpackDraw(f.int(record, wire.KeyPackedMove))
	if err != nil {
		f.fail(err)
		return
	}

	s := f.seatOf(seat.Index(), wire.KeyPackedMove)
	f.round.hands[s] = append(f.round.hands[s], drawn)
}

func (f *folder) discarded(record wire.Map) {
	move, err := wire.UnpackDiscard(f.int(record, wire.KeyPackedMove))
	if err != nil {
		f.fail(err)
		return
	}

	s := f.seatOf(move.Seat.Index(), wire.KeyPackedMove)
	f.take(s, move.Tile)
	f.round.discards[s]++
	f.round.discardKinds[s] = f.round.discardKinds[s].With(move.Tile.Kind())
}

func (f *folder) take(s int, id tile.TileID) {
	i := slices.Index(f.round.hands[s], id)
	if i < 0 {
		f.fail(fmt.Errorf("seat %d gives up tile %d it does not hold", s, id.Index()))
		return
	}

	f.round.hands[s] = slices.Delete(f.round.hands[s], i, i+1)
}

func (f *folder) riichiDeclared(record wire.Map) {
	s := f.seat(record, wire.KeySeat)
	if f.round.riichi[s] {
		return
	}

	seat := &f.game.Seats[s]
	if slices.Contains(f.round.riichi[:], true) {
		seat.RiichiChasing++
	}

	for earlier, deposited := range f.round.riichi {
		if deposited && !f.round.chased[earlier] {
			f.round.chased[earlier] = true
			f.game.Seats[earlier].RiichiChased++
		}
	}

	f.round.riichi[s] = true
	seat.Riichi++
	seat.RiichiTurns += f.round.discards[s]
	waits, err := f.waits(s)
	if err != nil {
		f.fail(err)
		return
	}

	if waits.Len() >= 2 {
		seat.RiichiMultiWait++
	}

	for kind := range waits.All() {
		if f.round.discardKinds[s].Contains(kind) {
			seat.RiichiFuriten++
			break
		}
	}
}

func (f *folder) waits(s int) (tile.Kinds, error) {
	closed, err := tile.KindCounts(f.round.hands[s])
	if err != nil {
		return tile.Kinds{}, fmt.Errorf("seat %d hand: %w", s, err)
	}

	melded, err := tile.KindCounts(f.round.closedKans[s])
	if err != nil {
		return tile.Kinds{}, fmt.Errorf("seat %d closed kans: %w", s, err)
	}

	return engine.Waits(closed, melded), nil
}

func (f *folder) melded(record wire.Map) {
	meld, err := wire.UnpackMeld(f.int(record, wire.KeyPackedMeld))
	if err != nil {
		f.fail(err)
		return
	}

	s := f.seatOf(meld.Caller.Index(), wire.KeyPackedMeld)
	if meld.Added.OK {
		f.take(s, meld.Added.Value)
	} else {
		for _, held := range meld.Tiles {
			if !meld.Called.OK || held != meld.Called.Value {
				f.take(s, held)
			}
		}
	}

	if meld.Kind == play.MeldClosedKan {
		f.round.closedKans[s] = append(f.round.closedKans[s], meld.Tiles...)
	}

	if !meld.Called.OK || meld.Added.OK || f.round.called[s] {
		return
	}

	f.round.called[s] = true
	f.game.Seats[s].Called++
}

func (f *folder) setNorthAside(record wire.Map) {
	north, ok := tile.NewTileID(f.int(record, wire.KeyTileID))
	if !ok {
		f.fail(fmt.Errorf("field %s is no tile id", wire.KeyTileID))
		return
	}

	f.take(f.seat(record, wire.KeySeat), north)
}

func (f *folder) roundEnded(record wire.Map) {
	switch wire.ResultType(f.int(record, wire.KeyResultType)) {
	case wire.ResultTsumo:
		winner := f.seat(record, wire.KeyWinnerSeat)
		f.won(winner, record)
		f.game.Seats[winner].Tsumo++
	case wire.ResultRon:
		f.dealtIn(f.seat(record, wire.KeyLoserSeat), f.objects(record, wire.KeyWinners))
	case wire.ResultExhaustiveDraw:
		f.drawn(record)
	case wire.ResultAbortiveDraw:
	}
}

func (f *folder) dealtIn(s int, wins []wire.Map) {
	loser := &f.game.Seats[s]
	loser.DealIns++
	if f.round.riichi[s] {
		loser.RiichiDealIns++
	}

	if f.round.called[s] {
		loser.CalledDealIns++
	}

	for _, win := range wins {
		loser.DealInPoints += f.won(f.seat(win, wire.KeyWinnerSeat), win)
	}
}

func (f *folder) drawn(record wire.Map) {
	for s := range f.game.Seats {
		f.game.Seats[s].ExhaustiveDraws++
	}

	for _, n := range f.ints(record, wire.KeyTenpaiSeats) {
		f.game.Seats[f.seatOf(n, wire.KeyTenpaiSeats)].TenpaiAtDraw++
	}
}

func (f *folder) won(s int, win wire.Map) int {
	seat := &f.game.Seats[s]
	if s == f.dealer {
		seat.DealerWins++
	}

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
	points := f.int(hand, wire.KeyPoints) * wire.ScoreDivisor
	seat.WinPoints += points
	limit := f.str(hand, wire.KeyHandLimit)
	if seat.WinLimits == nil {
		seat.WinLimits = make(map[string]int)
	}

	seat.WinLimits[limit]++
	isYakuman := limit == play.LimitYakuman.String() || limit == wire.HandLimitKazoeYakuman
	if !isYakuman {
		seat.WinHan += f.int(hand, wire.KeyHan)
	}

	var yakumanYaku []int
	for _, yaku := range f.objects(hand, wire.KeyYaku) {
		id := f.int(yaku, wire.KeyYakuID)
		if id == wire.YakuIDUraDora {
			seat.WinsUradora++
		}

		if isDoraYaku(id) {
			continue
		}

		if seat.Yaku == nil {
			seat.Yaku = make(map[int]int)
		}

		seat.Yaku[id]++
		if play.YakuID(id).IsYakuman() {
			yakumanYaku = append(yakumanYaku, id)
		}
	}

	if isYakuman {
		seat.Yakuman = append(seat.Yakuman, playerstats.YakumanWin{
			GameID: f.game.GameID, Seat: s, Round: f.roundIndex, Yaku: yakumanYaku,
		})
	}

	return points
}

func isDoraYaku(id int) bool {
	switch id {
	case wire.YakuIDDora, wire.YakuIDAkaDora, wire.YakuIDUraDora, wire.YakuIDNorthDora:
		return true
	}

	return false
}

func (f *folder) gameEnded(record wire.Map) {
	standings := f.objects(record, wire.KeyStandings)
	if len(standings) != len(f.game.Seats) {
		f.fail(fmt.Errorf("the game end lists %d standings, not one per seat", len(standings)))
		return
	}

	cause, _ := record.Str(wire.KeyEndCause)
	var listed [tile.MaxSeats]bool
	for i, standing := range standings {
		s := f.seat(standing, wire.KeySeat)
		if listed[s] {
			f.fail(fmt.Errorf("the game end lists seat %d twice", s))
			return
		}

		listed[s] = true
		place := f.place(standing, i)
		seat := &f.game.Seats[s]
		seat.Places[place-1]++
		seat.FinalScoreTenths += f.int(standing, wire.KeyFinalScore)
		score := f.int(standing, wire.KeyScore)
		seat.ScoreDelta += (score - f.startScores[s]) * wire.ScoreDivisor
		if score < 0 {
			seat.Negative++
			if cause == endCauseTobi {
				seat.Tobi++
			}
		}
	}

	f.ended = true
}

func (f *folder) place(standing wire.Map, index int) int {
	place := index + 1
	if _, ok := standing.Get(wire.KeyPlace); ok {
		place = f.int(standing, wire.KeyPlace)
	}

	if place < 1 || place > len(f.game.Seats) {
		f.fail(fmt.Errorf("seat %d has place %d", f.seat(standing, wire.KeySeat), place))
		return 1
	}

	return place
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

func (f *folder) str(m wire.Map, k wire.Key) string {
	s, ok := m.Str(k)
	if !ok {
		f.fail(fmt.Errorf("field %s is not a string", k))
	}

	return s
}

func (f *folder) seat(m wire.Map, k wire.Key) int {
	return f.seatOf(f.int(m, k), k)
}

func (f *folder) seatOf(s int, k wire.Key) int {
	if s < 0 || s >= len(f.game.Seats) {
		f.fail(fmt.Errorf("field %s is not a seat", k))
		return 0
	}

	return s
}

func (f *folder) ints(m wire.Map, k wire.Key) []int {
	v, _ := m.Get(k)
	items, ok := v.(wire.Array)
	if !ok {
		f.fail(fmt.Errorf("field %s is not an array", k))
		return nil
	}

	ints := make([]int, 0, len(items))
	for _, item := range items {
		n, isInt := item.(wire.Int)
		if !isInt {
			f.fail(fmt.Errorf("field %s is not an array of integers", k))
			return nil
		}

		ints = append(ints, int(n))
	}

	return ints
}

func (f *folder) tileIDs(ns []int, k wire.Key) []tile.TileID {
	ids := make([]tile.TileID, 0, len(ns))
	for _, n := range ns {
		id, ok := tile.NewTileID(n)
		if !ok {
			f.fail(fmt.Errorf("field %s holds no tile id %d", k, n))
			return nil
		}

		ids = append(ids, id)
	}

	return ids
}

func (f *folder) bySeat(entries []wire.Map, k wire.Key) []wire.Map {
	seated := make([]wire.Map, len(f.game.Seats))
	if len(entries) != len(seated) {
		f.fail(fmt.Errorf("field %s lists %d seats, not one per seat", k, len(entries)))
		return seated
	}

	for _, entry := range entries {
		s := f.seat(entry, wire.KeySeat)
		if seated[s] != nil {
			f.fail(fmt.Errorf("field %s lists seat %d twice", k, s))
			return seated
		}

		seated[s] = entry
	}

	return seated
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
