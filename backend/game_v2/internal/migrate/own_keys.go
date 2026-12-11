package migrate

import (
	"errors"
	"reflect"

	"github.com/MahjongRepository/ronin/backend/game_v2/internal/wire"
)

const (
	sharedKeysVersion       = "0.5-dev"
	beforeFuritenVersion    = "0.6-dev"
	sharedSeatControlReason = wire.KeyRiichiSticks
	sharedPaysHonba         = wire.KeyHonbaBonus
)

func (r *rewriter) keep(record wire.Map) (FailureKind, error) {
	event, _ := intOf(record, wire.KeyEventType)
	r.gameEnded = r.gameEnded || wire.EventType(event) == wire.EventGameEnd
	r.out = append(r.out, record)
	return 0, nil
}

func (r *rewriter) giveOwnKeys() error {
	for i, record := range r.out {
		own, err := withOwnKeys(record)
		if err != nil {
			return err
		}

		if !reflect.DeepEqual(own, record) {
			r.out[i] = own
			r.applied[TransformOwnKeys] = true
		}
	}

	return nil
}

func withOwnKeys(record wire.Map) (wire.Map, error) {
	event, _ := intOf(record, wire.KeyEventType)
	if wire.EventType(event) == wire.EventSeatControl {
		return renamed(record, sharedSeatControlReason, wire.KeySeatControlReason), nil
	}

	if wire.EventType(event) != wire.EventRoundEnd {
		return record, nil
	}

	winners, isRon := record.Get(wire.KeyWinners)
	if !isRon {
		return withOwnPaysHonba(record)
	}

	wins, isArray := winners.(wire.Array)
	if !isArray {
		return nil, errors.New("a round end's winners are no array")
	}

	owned := make(wire.Array, 0, len(wins))
	for _, item := range wins {
		win, isMap := item.(wire.Map)
		if !isMap {
			return nil, errors.New("a round end's winner is no map")
		}

		own, err := withOwnPaysHonba(win)
		if err != nil {
			return nil, err
		}

		owned = append(owned, own)
	}

	return replaced(record, wire.KeyWinners, owned), nil
}

func withOwnPaysHonba(win wire.Map) (wire.Map, error) {
	liability, hasPao := win.Get(wire.KeyPaoLiability)
	if !hasPao {
		return win, nil
	}

	shared, isMap := liability.(wire.Map)
	if !isMap {
		return nil, errors.New("a win's pao liability is no map")
	}

	return replaced(win, wire.KeyPaoLiability, renamed(shared, sharedPaysHonba, wire.KeyPaysHonba)), nil
}

func renamed(m wire.Map, from, to wire.Key) wire.Map {
	var out wire.Map
	for _, f := range m {
		if f.Key == from {
			f.Key = to
		}

		out = append(out, f)
	}

	return out
}
