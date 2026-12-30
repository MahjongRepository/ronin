package messaging

import (
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
	"github.com/MahjongRepository/ronin/backend/game/internal/wire"
	"github.com/MahjongRepository/ronin/backend/internal/achievements"
	"github.com/MahjongRepository/ronin/backend/internal/character"
	"github.com/MahjongRepository/ronin/backend/internal/ranks"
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
	decisionStepType         = "decision_step"
	achievementsUnlockedType = "achievements_unlocked"
	rankedSettledType        = "ranked_settled"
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

func RankedSettled(before ranks.Progress, outcome ranks.Outcome, game ranks.Game) wire.Map {
	m := wire.Map{
		{Key: wire.KeySessionType, Value: wire.Str(rankedSettledType)},
		{Key: wire.KeyRankBefore, Value: rankProgress(before)},
		{Key: wire.KeyRankAfter, Value: rankProgress(outcome.After)},
	}
	if outcome.Change != ranks.Unchanged {
		m = append(m, wire.Field{Key: wire.KeyRankChange, Value: wire.Str(outcome.Change)})
	}

	if step, hasNext := outcome.After.NextStep(game); hasNext {
		m = append(m, wire.Field{Key: wire.KeyRankNextStep, Value: rankNextStep(step)})
	}

	return m
}

func rankProgress(p ranks.Progress) wire.Map {
	m := wire.Map{
		{Key: wire.KeyRank, Value: wire.Str(p.Rank.Code())},
		{Key: wire.KeyRankTotal, Value: wire.Int(p.Total)},
	}
	if next, hasNext := p.Rank.Next(); hasNext {
		m = append(m,
			wire.Field{Key: wire.KeyRankBarStart, Value: wire.Int(p.Rank.Line())},
			wire.Field{Key: wire.KeyRankBarEnd, Value: wire.Int(next.Start())})
	}

	return m
}

func rankNextStep(step ranks.NextStep) wire.Map {
	m := wire.Map{
		{Key: wire.KeyRank, Value: wire.Str(step.Rank.Code())},
		{Key: wire.KeyRankPointsMissing, Value: wire.Int(step.Missing)},
		{Key: wire.KeyRankFirstPays, Value: wire.Int(step.FirstPays)},
	}
	if step.WorstPlaceOrZero > 0 {
		m = append(m, wire.Field{Key: wire.KeyRankWorstPlace, Value: wire.Int(step.WorstPlaceOrZero)})
	}

	return m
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
	Ranked   play.Option[RankedOptions]
}

type RankedOptions struct {
	Seats                    []RankedSeat
	RegisteredRecipientStake play.Option[RankedStake]
}

type RankedStake struct {
	OutcomesByPlace []ranks.Outcome
	Total           int
}

type RankedSeat struct {
	Rank     ranks.Rank
	BotLevel play.Option[string]
}

func (o RankedOptions) payload() wire.Map {
	seats := make(wire.Array, 0, len(o.Seats))
	for _, seat := range o.Seats {
		if seat.BotLevel.OK {
			seats = append(seats, wire.Map{{Key: wire.KeyBotLevel, Value: wire.Str(seat.BotLevel.Value)}})
		} else {
			seats = append(seats, wire.Map{{Key: wire.KeyRank, Value: wire.Str(seat.Rank.Code())}})
		}
	}

	m := wire.Map{{Key: wire.KeyRankedSeats, Value: seats}}
	stake := o.RegisteredRecipientStake
	if !stake.OK {
		return append(m, wire.Field{Key: wire.KeyRankedAsGuest, Value: wire.Bool(true)})
	}

	outcomes := make(wire.Array, 0, len(stake.Value.OutcomesByPlace))
	for _, outcome := range stake.Value.OutcomesByPlace {
		outcomes = append(outcomes, rankOutcome(outcome))
	}

	return append(m,
		wire.Field{Key: wire.KeyRankTotal, Value: wire.Int(stake.Value.Total)},
		wire.Field{Key: wire.KeyRankOutcomes, Value: outcomes})
}

func rankOutcome(outcome ranks.Outcome) wire.Map {
	m := wire.Map{
		{Key: wire.KeyRank, Value: wire.Str(outcome.After.Rank.Code())},
		{Key: wire.KeyRankTotal, Value: wire.Int(outcome.After.Total)},
	}
	if outcome.Change != ranks.Unchanged {
		m = append(m, wire.Field{Key: wire.KeyRankChange, Value: wire.Str(outcome.Change)})
	}

	return m
}

func (o GameOptions) Payload() wire.Map {
	payload := wire.Map{{Key: wire.KeyHints, Value: wire.Bool(o.Hints)}}
	if o.TestPlay {
		payload = append(payload, wire.Field{Key: wire.KeyTestPlay, Value: wire.Bool(true)})
	}

	return optionField(payload, wire.KeyRanked, o.Ranked, func(ranked RankedOptions) wire.Value { return ranked.payload() })
}

func StampGameOptions(m wire.Map, options GameOptions) wire.Map {
	return with(m, wire.KeyGameOptions, options.Payload())
}

func StampReturnWait(m wire.Map, seconds int) wire.Map {
	return with(m, wire.KeyReturnWait, wire.Int(seconds))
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
