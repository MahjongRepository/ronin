package messaging

import (
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
	"github.com/MahjongRepository/ronin/backend/game/internal/wire"
	"github.com/MahjongRepository/ronin/backend/internal/achievements"
	"github.com/MahjongRepository/ronin/backend/internal/character"
)

type SessionErrorCode string

const (
	SessionAlreadyInGame          SessionErrorCode = "already_in_game"
	SessionNotInGame              SessionErrorCode = "not_in_game"
	SessionGameNotStarted         SessionErrorCode = "game_not_started"
	SessionInvalidMessage         SessionErrorCode = "invalid_message"
	SessionInternalError          SessionErrorCode = "internal_error"
	SessionReconnectNoSession     SessionErrorCode = "reconnect_no_session"
	SessionReconnectGameMismatch  SessionErrorCode = "reconnect_game_mismatch"
	SessionReconnectRetryLater    SessionErrorCode = "reconnect_retry_later"
	SessionReconnectAlreadyActive SessionErrorCode = "reconnect_already_active"
	SessionInvalidTicket          SessionErrorCode = "invalid_ticket"
	SessionJoinGameNotFound       SessionErrorCode = "join_game_not_found"
	SessionJoinGameAlreadyStarted SessionErrorCode = "join_game_already_started"
	SessionJoinGameNoSession      SessionErrorCode = "join_game_no_session"
	SessionRateLimited            SessionErrorCode = "rate_limited"
)

const (
	sessionErrorType         = "session_error"
	gameJoinedType           = "game_joined"
	gameReconnectedType      = "game_reconnected"
	seatControlType          = "seat_control"
	stickerType              = "sticker"
	callClosedType           = "call_closed"
	startConfirmedType       = "start_confirmed"
	decisionStepType         = "decision_step"
	achievementsUnlockedType = "achievements_unlocked"
	pongType                 = "pong"
)

type Seconds struct {
	fraction play.Option[float64]
	whole    int
}

func WholeSeconds(n int) Seconds {
	return Seconds{whole: n}
}

func FractionalSeconds(s float64) Seconds {
	return Seconds{fraction: play.Some(s)}
}

func (s Seconds) value() wire.Value {
	if s.fraction.OK {
		return wire.Float(s.fraction.Value)
	}

	return wire.Int(s.whole)
}

func SessionError(code SessionErrorCode, message string, waitID play.Option[int]) wire.Map {
	m := wire.Map{
		{Key: wire.KeySessionType, Value: wire.Str(sessionErrorType)},
		{Key: wire.KeySessionErrorCode, Value: wire.Str(code)},
		{Key: wire.KeySessionErrorMessage, Value: wire.Str(message)},
	}
	return optionField(m, wire.KeyWaitID, waitID, func(id int) wire.Value { return wire.Int(id) })
}

func GameJoined(pendingGameTimeout float64) wire.Map {
	return wire.Map{
		{Key: wire.KeySessionType, Value: wire.Str(gameJoinedType)},
		{Key: wire.KeyPendingGameTimeout, Value: wire.Float(pendingGameTimeout)},
	}
}

func SeatControl(seat tile.Seat, reason play.Option[wire.SeatControlReason]) wire.Map {
	m := wire.Map{
		{Key: wire.KeySessionType, Value: wire.Str(seatControlType)},
		{Key: wire.KeySeat, Value: seatValue(seat)},
	}
	return optionField(m, wire.KeySeatControlReason, reason, func(r wire.SeatControlReason) wire.Value {
		return wire.Int(r)
	})
}

func Sticker(seat tile.Seat, characterID character.ID, sticker int) wire.Map {
	return wire.Map{
		{Key: wire.KeySessionType, Value: wire.Str(stickerType)},
		{Key: wire.KeySeat, Value: seatValue(seat)},
		{Key: wire.KeyCharacter, Value: wire.Int(characterID)},
		{Key: wire.KeySticker, Value: wire.Int(sticker)},
	}
}

func CallClosed() wire.Map {
	return wire.Map{{Key: wire.KeySessionType, Value: wire.Str(callClosedType)}}
}

func StartConfirmed() wire.Map {
	return wire.Map{{Key: wire.KeySessionType, Value: wire.Str(startConfirmedType)}}
}

func DecisionStep(waitID int, bank Seconds) wire.Map {
	return wire.Map{
		{Key: wire.KeySessionType, Value: wire.Str(decisionStepType)},
		{Key: wire.KeyWaitID, Value: wire.Int(waitID)},
		{Key: wire.KeyBankSeconds, Value: bank.value()},
	}
}

// AchievementsUnlocked tells a player, after the game's end, what the game unlocked for them.
func AchievementsUnlocked(unlocks []achievements.Unlock) wire.Map {
	list := make(wire.Array, 0, len(unlocks))
	for _, unlock := range unlocks {
		list = append(list, wire.Map{
			{Key: wire.KeyAchievementID, Value: wire.Int(unlock.ID)},
			{Key: wire.KeyAchievementTier, Value: wire.Str(unlock.Tier)},
		})
	}

	return wire.Map{
		{Key: wire.KeySessionType, Value: wire.Str(achievementsUnlockedType)},
		{Key: wire.KeyAchievements, Value: list},
	}
}

// Pong answers a ping, carrying the ping's id when it named one.
func Pong(pingID play.Option[int]) wire.Map {
	m := wire.Map{{Key: wire.KeySessionType, Value: wire.Str(pongType)}}
	return optionField(m, wire.KeyPingID, pingID, func(id int) wire.Value { return wire.Int(id) })
}

type TimerSettings struct {
	BaseTurn            float64
	Bank                float64
	MaxBank             float64
	RoundAdvanceTimeout float64
	GameStartConfirm    float64
}

func (s TimerSettings) Payload() wire.Map {
	return wire.Map{
		{Key: wire.KeyBaseTurnSeconds, Value: wire.Float(s.BaseTurn)},
		{Key: wire.KeyBankSeconds, Value: wire.Float(s.Bank)},
		{Key: wire.KeyMaxBankSeconds, Value: wire.Float(s.MaxBank)},
		{Key: wire.KeyRoundAdvanceTimeout, Value: wire.Float(s.RoundAdvanceTimeout)},
		{Key: wire.KeyGameStartConfirm, Value: wire.Float(s.GameStartConfirm)},
	}
}

func StampViewerSeat(m wire.Map, seat tile.Seat) wire.Map {
	return with(m, wire.KeySeat, seatValue(seat))
}

func StampTimerSettings(m wire.Map, timer TimerSettings) wire.Map {
	return with(m, wire.KeyTimerSettings, timer.Payload())
}

type GameOptions struct {
	Hints    bool
	TestPlay bool
}

func (o GameOptions) Payload() wire.Map {
	payload := wire.Map{{Key: wire.KeyHints, Value: wire.Bool(o.Hints)}}
	if o.TestPlay {
		payload = append(payload, wire.Field{Key: wire.KeyTestPlay, Value: wire.Bool(true)})
	}

	return payload
}

func StampGameOptions(m wire.Map, options GameOptions) wire.Map {
	return with(m, wire.KeyGameOptions, options.Payload())
}

func StampPause(m wire.Map, waitID int, timeout Seconds) wire.Map {
	return withAll(m,
		wire.Field{Key: wire.KeyWaitID, Value: wire.Int(waitID)},
		wire.Field{Key: wire.KeyRoundAdvanceSeconds, Value: timeout.value()})
}

type Pause struct {
	Owed  bool
	Timer play.Option[PauseTimer]
}

type PauseTimer struct {
	Elapsed float64
	Timeout Seconds
}

func GameReconnected(snapshot wire.Map, waitID int, pause play.Option[Pause], timer TimerSettings) wire.Map {
	m := with(snapshot, wire.KeySessionType, wire.Str(gameReconnectedType))
	m = with(m, wire.KeyWaitID, wire.Int(waitID))
	if pause.OK {
		m = with(m, wire.KeyConfirmationOwed, wire.Bool(pause.Value.Owed))
		if running := pause.Value.Timer; pause.Value.Owed && running.OK {
			m = with(m, wire.KeyWaitElapsed, wire.Float(running.Value.Elapsed))
			m = with(m, wire.KeyRoundAdvanceSeconds, running.Value.Timeout.value())
		}
	}

	return StampTimerSettings(m, timer)
}
