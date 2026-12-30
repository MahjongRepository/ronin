package session

import (
	"fmt"
	"time"

	"github.com/MahjongRepository/ronin/backend/game/internal/bots"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
	"github.com/MahjongRepository/ronin/backend/game/internal/wire"
	"github.com/MahjongRepository/ronin/backend/internal/character"
)

type savedStart struct {
	Seed            engine.Seed                 `json:"seed"`
	Ruleset         play.Ruleset                `json:"ruleset"`
	Players         []PlayerSpec                `json:"players"`
	BotLevels       []bots.Level                `json:"bot_levels"`
	BotCharacters   []play.Option[character.ID] `json:"bot_characters"`
	Seating         Seating                     `json:"seating"`
	Settings        GameSettings                `json:"settings"`
	StartedAt       time.Time                   `json:"started_at"`
	TicketsExpireAt time.Time                   `json:"tickets_expire_at"`
	AbsentSeats     []int                       `json:"absent_seats"`
}

type savedState struct {
	Participants []savedParticipant `json:"participants"`
}

type savedParticipant struct {
	Bank         time.Duration `json:"bank"`
	WaitID       int           `json:"wait_id"`
	ClaimOwner   string        `json:"claim_owner"`
	ClaimVersion int           `json:"claim_version"`
}

type savedStepKind string

const (
	savedBegin       savedStepKind = "begin"
	savedDeal        savedStepKind = "deal"
	savedAct         savedStepKind = "act"
	savedSeatControl savedStepKind = "seat_control"
)

type savedStep struct {
	Kind    savedStepKind                       `json:"kind"`
	Seat    int                                 `json:"seat,omitzero"`
	Action  savedAction                         `json:"action,omitzero"`
	StandIn play.Option[wire.SeatControlReason] `json:"stand_in,omitzero"`
}

type savedAction struct {
	Kind  play.ActionKind `json:"kind"`
	Tiles [2]int          `json:"tiles,omitzero"`
	Kan   play.KanKind    `json:"kan,omitzero"`
}

func savedActionOf(action play.Action) savedAction {
	saved := savedAction{Kind: action.Kind()}
	if held, ok := action.Held(); ok {
		saved.Tiles = [2]int{held[0].Index(), held[1].Index()}
	}

	if id, ok := action.Tile(); ok {
		saved.Tiles[0] = id.Index()
	}

	if kan, ok := action.Kan(); ok {
		saved.Kan = kan
	}

	return saved
}

func (s savedAction) action() (play.Action, error) {
	var tiles [2]tile.TileID
	for i, index := range s.Tiles {
		id, ok := tile.NewTileID(index)
		if !ok {
			return play.Action{}, fmt.Errorf("a saved action names no tile: id %d", index)
		}

		tiles[i] = id
	}

	switch s.Kind {
	case play.ActionDiscard:
		return play.DiscardAction(tiles[0]), nil
	case play.ActionRiichi:
		return play.RiichiAction(tiles[0]), nil
	case play.ActionTsumo:
		return play.TsumoAction(), nil
	case play.ActionRon:
		return play.RonAction(), nil
	case play.ActionKyuushu:
		return play.KyuushuAction(), nil
	case play.ActionPass:
		return play.PassAction(), nil
	case play.ActionPon:
		return play.PonAction(tiles), nil
	case play.ActionChi:
		return play.ChiAction(tiles), nil
	case play.ActionKan:
		switch s.Kan {
		case play.KanClosed, play.KanAdded, play.KanOpen:
			return play.KanAction(s.Kan, tiles[0]), nil
		}

		return play.Action{}, fmt.Errorf("a saved kan has an unknown kind %d", s.Kan)
	case play.ActionNuki:
		return play.NukiAction(tiles[0]), nil
	}

	return play.Action{}, fmt.Errorf("a saved action has an unknown kind %d", s.Kind)
}
