package replay

import (
	"errors"
	"fmt"
	"slices"
	"strconv"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
	"github.com/MahjongRepository/ronin/backend/game/internal/wire"
)

var seatKeys = []wire.Key{
	wire.KeySeat, wire.KeyDealer, wire.KeyCurrentPlayer, wire.KeyWinnerSeat, wire.KeyLoserSeat, wire.KeyPaoSeat,
}

var seatListKeys = []wire.Key{
	wire.KeyHeadBumpedSeats, wire.KeyNotenSeats, wire.KeyQualifyingSeats, wire.KeyRonCallers, wire.KeyTenpaiSeats,
}

func checkLaterRecord(record wire.Map, table tile.Table) error {
	if _, named := record.Get(wire.KeyGameMode); named {
		return errors.New("only the game start names a game mode")
	}

	var err error
	switch event := eventOf(record); event {
	case play.Some(wire.EventDraw):
		err = checkDrawSeat(record, table)
	case play.Some(wire.EventDiscard):
		err = checkDiscardSeat(record, table)
	case play.Some(wire.EventRoundStarted):
		err = checkEntryPerSeat(fieldOf(record, wire.KeyPlayers), table)
	case play.Some(wire.EventGameEnd):
		err = checkEntryPerSeat(fieldOf(record, wire.KeyStandings), table)
	}
	if err != nil {
		return err
	}

	return checkSeats(record, table)
}

func checkSeats(record wire.Map, table tile.Table) error {
	for _, f := range record {
		err := checkFieldSeats(f, table)
		if err != nil {
			return fmt.Errorf("%s: %w", f.Key, err)
		}
	}

	return nil
}

func checkFieldSeats(f wire.Field, table tile.Table) error {
	switch {
	case slices.Contains(seatKeys, f.Key):
		return checkSeat(f.Value, table)
	case slices.Contains(seatListKeys, f.Key):
		return checkEach(f.Value, table, checkSeat)
	case f.Key == wire.KeyScores || f.Key == wire.KeyScoreChanges:
		return checkScoreKeys(f.Value, table)
	case f.Key == wire.KeyPackedMeld:
		return checkMeldSeats(f.Value, table)
	case f.Key == wire.KeyMelds:
		return checkEach(f.Value, table, checkMeldSeats)
	}

	if nested, ok := f.Value.(wire.Map); ok {
		return checkSeats(nested, table)
	}

	return checkEach(f.Value, table, func(v wire.Value, table tile.Table) error {
		nested, _ := v.(wire.Map)
		return checkSeats(nested, table)
	})
}

func checkEntryPerSeat(list wire.Value, table tile.Table) error {
	entries, _ := list.(wire.Array)
	var listed [tile.MaxSeats]bool
	for _, entry := range entries {
		named, _ := entry.(wire.Map)
		s, ok := seatField(named, wire.KeySeat)
		if !ok || listed[s.Index()] {
			return errors.New("an entry names no seat or one listed before it")
		}

		listed[s.Index()] = true
	}

	if len(entries) != table.SeatCount() {
		return fmt.Errorf("%d entries at a table of %d", len(entries), table.SeatCount())
	}

	return nil
}

func checkEach(list wire.Value, table tile.Table, check func(wire.Value, tile.Table) error) error {
	items, _ := list.(wire.Array)
	for _, item := range items {
		err := check(item, table)
		if err != nil {
			return err
		}
	}

	return nil
}

func checkSeat(v wire.Value, table tile.Table) error {
	s, ok := seatOf(v)
	if !ok {
		return fmt.Errorf("%v is no seat", v)
	}

	return checkSeated(s, table)
}

func checkSeated(s tile.Seat, table tile.Table) error {
	if s.Index() >= table.SeatCount() {
		return fmt.Errorf("seat %d is outside the table of %d", s.Index(), table.SeatCount())
	}

	return nil
}

func checkScoreKeys(v wire.Value, table tile.Table) error {
	scores, _ := v.(wire.StrMap)
	for _, f := range scores {
		n, err := strconv.Atoi(f.Key)
		if err != nil {
			return err
		}

		err = checkSeat(wire.Int(n), table)
		if err != nil {
			return err
		}
	}

	return nil
}

func checkDrawSeat(record wire.Map, table tile.Table) error {
	packed, _ := record.Int(wire.KeyPackedMove)
	s, _, err := wire.UnpackDraw(packed)
	if err != nil {
		return err
	}

	return checkSeated(s, table)
}

func checkDiscardSeat(record wire.Map, table tile.Table) error {
	packed, _ := record.Int(wire.KeyPackedMove)
	move, err := wire.UnpackDiscard(packed)
	if err != nil {
		return err
	}

	return checkSeated(move.Seat, table)
}

func checkMeldSeats(v wire.Value, table tile.Table) error {
	packed, _ := v.(wire.Int)
	meld, err := wire.UnpackMeld(int(packed))
	if err != nil {
		return err
	}

	err = checkSeated(meld.Caller, table)
	if err != nil {
		return err
	}

	return checkSeated(meld.From.Value, table)
}
