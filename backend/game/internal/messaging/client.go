package messaging

import (
	"time"
	"unicode/utf8"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
	"github.com/MahjongRepository/ronin/backend/game/internal/wire"
)

// A code is never renumbered or reused.
type ClientMessageType uint8

const (
	ClientGameAction   ClientMessageType = 3
	ClientReconnect    ClientMessageType = 6
	ClientJoinGame     ClientMessageType = 7
	ClientResync       ClientMessageType = 8
	ClientPing         ClientMessageType = 9
	ClientSticker      ClientMessageType = 10
	ClientFreeze       ClientMessageType = 11
	ClientDecisionStep ClientMessageType = 12
)

// A code is never renumbered or reused.
type GameAction uint8

const (
	GameActionDiscard      GameAction = 0
	GameActionRiichi       GameAction = 1
	GameActionTsumo        GameAction = 2
	GameActionRon          GameAction = 3
	GameActionPon          GameAction = 4
	GameActionChi          GameAction = 5
	GameActionKan          GameAction = 6
	GameActionKyuushu      GameAction = 7
	GameActionPass         GameAction = 8
	GameActionConfirmRound GameAction = 9
	GameActionNuki         GameAction = 10
)

const (
	maxTicketLength  = 2000
	maxClaimIDLength = 64
	maxFreeze        = time.Hour
	maxFreezeAge     = 24 * time.Hour
	maxOmitted       = 1_000_000
)

type FreezeCause string

const (
	FreezeNetwork FreezeCause = "network"
	FreezePage    FreezeCause = "page"
)

// FreezeLink is what still came over the connection while the server did not answer in time.
type FreezeLink string

const (
	FreezeLinkDead   FreezeLink = "dead"
	FreezeLinkOneWay FreezeLink = "one_way"
	FreezeLinkSlow   FreezeLink = "slow"
)

type FreezeOutcome string

const (
	FreezeRecovered   FreezeOutcome = "recovered"
	FreezeReconnected FreezeOutcome = "reconnected"
)

//sumtype:decl
type ClientMessage interface {
	isClientMessage()
}

type GameActionMessage struct {
	Action GameAction
	WaitID int
	Play   play.Option[play.Action]
	Called play.Option[tile.TileID]
}

// Claim is a client's claim on its seat: the seat version it read from the lobby and the id it
// made for itself, which it sends unchanged on every join and reconnect of that handoff.
type Claim struct {
	ID          string
	SeatVersion int
}

type ReconnectMessage struct {
	Ticket string
	Claim  play.Option[Claim]
}

type JoinGameMessage struct {
	Ticket string
	Claim  play.Option[Claim]
}

type ResyncMessage struct{}

type StickerMessage struct {
	Sticker int
}

type DecisionStepMessage struct {
	WaitID int
}

// FreezeMessage is a freeze the client's player sat through, which ended EndedAgo before it was
// sent, perhaps on an earlier socket. Link is a network freeze's; Omitted counts those not kept.
type FreezeMessage struct {
	Cause    FreezeCause
	Link     play.Option[FreezeLink]
	Duration time.Duration
	Outcome  FreezeOutcome
	EndedAgo time.Duration
	Omitted  int
}

func (GameActionMessage) isClientMessage()   {}
func (ReconnectMessage) isClientMessage()    {}
func (JoinGameMessage) isClientMessage()     {}
func (ResyncMessage) isClientMessage()       {}
func (StickerMessage) isClientMessage()      {}
func (FreezeMessage) isClientMessage()       {}
func (DecisionStepMessage) isClientMessage() {}

type InvalidMessageError struct {
	Reason string
}

func (e InvalidMessageError) Error() string {
	return "invalid client message: " + e.Reason
}

func ParseClientMessage(m wire.Map) (ClientMessage, error) {
	typ, ok := m.Int(wire.KeyEventType)
	switch {
	case !ok:
		return nil, InvalidMessageError{Reason: "no message type"}
	case typ == int(ClientGameAction):
		return parseGameAction(m)
	case typ == int(ClientReconnect):
		ticket, claim, err := parseIdentity(m)
		return ReconnectMessage{Ticket: ticket, Claim: claim}, err
	case typ == int(ClientJoinGame):
		ticket, claim, err := parseIdentity(m)
		return JoinGameMessage{Ticket: ticket, Claim: claim}, err
	case typ == int(ClientResync):
		return ResyncMessage{}, nil
	case typ == int(ClientSticker):
		return parseSticker(m)
	case typ == int(ClientFreeze):
		return parseFreeze(m)
	case typ == int(ClientDecisionStep):
		return parseDecisionStep(m)
	}

	return nil, InvalidMessageError{Reason: "unknown message type"}
}

func RefusedWaitID(m wire.Map) (int, bool) {
	typ, isInt := m.Int(wire.KeyEventType)
	waitID, ok := m.Int(wire.KeyWaitID)
	return waitID, isInt && typ == int(ClientGameAction) && ok && waitID >= 0
}

// ParsePingID returns the id a ping asks its pong to carry, absent for an untagged ping.
func ParsePingID(m wire.Map) (play.Option[int], error) {
	_, tagged := m.Get(wire.KeyPingID)
	if !tagged {
		return play.Option[int]{}, nil
	}

	id, ok := m.Int(wire.KeyPingID)
	if !ok || id < 0 {
		return play.Option[int]{}, InvalidMessageError{Reason: "mistyped ping id"}
	}

	return play.Some(id), nil
}

func parseFreeze(m wire.Map) (ClientMessage, error) {
	cause, _ := m.Str(wire.KeyFreezeCause)
	outcome, _ := m.Str(wire.KeyFreezeOutcome)
	millis, isInt := m.Int(wire.KeyFreezeMillis)
	agoMillis, agoIsInt := m.Int(wire.KeyFreezeEndedAgo)
	omitted, omittedIsInt := m.Int(wire.KeyFreezesOmitted)
	message := FreezeMessage{Cause: FreezeCause(cause), Outcome: FreezeOutcome(outcome), Omitted: omitted}
	switch {
	case message.Cause != FreezeNetwork && message.Cause != FreezePage:
		return nil, InvalidMessageError{Reason: "unknown freeze cause"}
	case message.Outcome != FreezeRecovered && message.Outcome != FreezeReconnected:
		return nil, InvalidMessageError{Reason: "unknown freeze outcome"}
	case !isInt || millis < 1 || millis > int(maxFreeze.Milliseconds()):
		return nil, InvalidMessageError{Reason: "freeze duration out of range"}
	case !agoIsInt || agoMillis < 0 || agoMillis > int(maxFreezeAge.Milliseconds()):
		return nil, InvalidMessageError{Reason: "freeze age out of range"}
	case !omittedIsInt || omitted < 0 || omitted > maxOmitted:
		return nil, InvalidMessageError{Reason: "omitted freeze count out of range"}
	}

	link, err := parseFreezeLink(m, message.Cause)
	if err != nil {
		return nil, err
	}

	message.Link = link
	message.Duration = time.Duration(millis) * time.Millisecond
	message.EndedAgo = time.Duration(agoMillis) * time.Millisecond
	return message, nil
}

func parseFreezeLink(m wire.Map, cause FreezeCause) (play.Option[FreezeLink], error) {
	_, named := m.Get(wire.KeyFreezeLink)
	if named != (cause == FreezeNetwork) {
		return play.Option[FreezeLink]{}, InvalidMessageError{Reason: "a network freeze alone names its link"}
	}

	if !named {
		return play.Option[FreezeLink]{}, nil
	}

	name, _ := m.Str(wire.KeyFreezeLink)
	switch link := FreezeLink(name); link {
	case FreezeLinkDead, FreezeLinkOneWay, FreezeLinkSlow:
		return play.Some(link), nil
	}

	return play.Option[FreezeLink]{}, InvalidMessageError{Reason: "unknown freeze link"}
}

func parseSticker(m wire.Map) (ClientMessage, error) {
	sticker, ok := m.Int(wire.KeySticker)
	if !ok || sticker < 1 {
		return nil, InvalidMessageError{Reason: "no sticker id"}
	}

	return StickerMessage{Sticker: sticker}, nil
}

func parseDecisionStep(m wire.Map) (ClientMessage, error) {
	waitID, ok := m.Int(wire.KeyWaitID)
	if !ok || waitID < 0 {
		return nil, InvalidMessageError{Reason: "no wait id"}
	}

	return DecisionStepMessage{WaitID: waitID}, nil
}

func parseIdentity(m wire.Map) (string, play.Option[Claim], error) {
	ticket, err := parseTicket(m)
	if err != nil {
		return "", play.Option[Claim]{}, err
	}

	claim, err := parseClaim(m)
	return ticket, claim, err
}

func parseClaim(m wire.Map) (play.Option[Claim], error) {
	_, hasVersion := m.Get(wire.KeySeatVersion)
	_, hasID := m.Get(wire.KeyClaimID)
	if !hasVersion && !hasID {
		return play.Option[Claim]{}, nil
	}

	version, isInt := m.Int(wire.KeySeatVersion)
	id, isStr := m.Str(wire.KeyClaimID)
	switch {
	case !isInt || !isStr:
		return play.Option[Claim]{}, InvalidMessageError{Reason: "incomplete or mistyped seat claim"}
	case version < 0:
		return play.Option[Claim]{}, InvalidMessageError{Reason: "negative seat version"}
	}

	if length := utf8.RuneCountInString(id); length == 0 || length > maxClaimIDLength {
		return play.Option[Claim]{}, InvalidMessageError{Reason: "claim id of the wrong length"}
	}

	return play.Some(Claim{ID: id, SeatVersion: version}), nil
}

func parseTicket(m wire.Map) (string, error) {
	ticket, ok := m.Str(wire.KeyGameTicket)
	if !ok {
		return "", InvalidMessageError{Reason: "no game ticket"}
	}

	if length := utf8.RuneCountInString(ticket); length == 0 || length > maxTicketLength {
		return "", InvalidMessageError{Reason: "game ticket of the wrong length"}
	}

	return ticket, nil
}

func parseGameAction(m wire.Map) (ClientMessage, error) {
	waitID, ok := m.Int(wire.KeyWaitID)
	if !ok || waitID < 0 {
		return nil, InvalidMessageError{Reason: "no wait id"}
	}

	code, ok := m.Int(wire.KeyAction)
	if !ok || code < int(GameActionDiscard) || code > int(GameActionNuki) {
		return nil, InvalidMessageError{Reason: "unknown game action"}
	}

	return parseAction(m, GameActionMessage{Action: GameAction(code), WaitID: waitID})
}

func parseAction(m wire.Map, message GameActionMessage) (ClientMessage, error) {
	switch message.Action {
	case GameActionTsumo:
		message.Play = play.Some(play.TsumoAction())
	case GameActionRon:
		message.Play = play.Some(play.RonAction())
	case GameActionKyuushu:
		message.Play = play.Some(play.KyuushuAction())
	case GameActionPass:
		message.Play = play.Some(play.PassAction())
	case GameActionConfirmRound:
	case GameActionDiscard, GameActionRiichi:
		return parseDiscard(m, message)
	case GameActionPon, GameActionChi:
		return parseCall(m, message)
	case GameActionKan:
		return parseKan(m, message)
	case GameActionNuki:
		return parseNuki(m, message)
	}

	return message, nil
}

func parseDiscard(m wire.Map, message GameActionMessage) (ClientMessage, error) {
	id, err := tileField(m)
	if err != nil {
		return nil, err
	}

	message.Play = play.Some(play.DiscardAction(id))
	if message.Action == GameActionRiichi {
		message.Play = play.Some(play.RiichiAction(id))
	}

	return message, nil
}

func parseNuki(m wire.Map, message GameActionMessage) (ClientMessage, error) {
	id, err := tileField(m)
	if err != nil {
		return nil, err
	}

	message.Play = play.Some(play.NukiAction(id))
	return message, nil
}

func parseCall(m wire.Map, message GameActionMessage) (ClientMessage, error) {
	id, err := tileField(m)
	if err != nil {
		return nil, err
	}

	held, err := heldTiles(m)
	if err != nil {
		return nil, err
	}

	message.Called = play.Some(id)
	message.Play = play.Some(play.PonAction(held))
	if message.Action == GameActionChi {
		message.Play = play.Some(play.ChiAction(held))
	}

	return message, nil
}

func tileOf(v wire.Value) (tile.TileID, bool) {
	n, ok := v.(wire.Int)
	if !ok {
		return tile.TileID{}, false
	}

	return tile.NewTileID(int(n))
}

func tileField(m wire.Map) (tile.TileID, error) {
	v, _ := m.Get(wire.KeyTileID)
	id, ok := tileOf(v)
	if !ok {
		return tile.TileID{}, InvalidMessageError{Reason: "no tile id from 0 to 135"}
	}

	return id, nil
}

func heldTiles(m wire.Map) ([2]tile.TileID, error) {
	var held [2]tile.TileID
	v, _ := m.Get(wire.KeySequenceTiles)
	tiles, ok := v.(wire.Array)
	if !ok || len(tiles) != len(held) {
		return held, InvalidMessageError{Reason: "no two held tiles"}
	}

	for i, t := range tiles {
		held[i], ok = tileOf(t)
		if !ok {
			return held, InvalidMessageError{Reason: "a held tile is no tile id from 0 to 135"}
		}
	}

	return held, nil
}

func parseKan(m wire.Map, message GameActionMessage) (ClientMessage, error) {
	id, err := tileField(m)
	if err != nil {
		return nil, err
	}

	name, _ := m.Str(wire.KeyActionKanType)
	kind, ok := kanKindOf(name)
	if !ok {
		return nil, InvalidMessageError{Reason: "no kan type"}
	}

	message.Play = play.Some(play.KanAction(kind, id))
	if kind == play.KanOpen {
		message.Called = play.Some(id)
	}

	return message, nil
}

const (
	kanOpenName   = "open"
	kanClosedName = "closed"
	kanAddedName  = "added"
)

func kanKindOf(name string) (play.KanKind, bool) {
	switch name {
	case kanOpenName:
		return play.KanOpen, true
	case kanClosedName:
		return play.KanClosed, true
	case kanAddedName:
		return play.KanAdded, true
	}

	return play.KanOpen, false
}

func kanName(kind play.KanKind) string {
	switch kind {
	case play.KanOpen:
		return kanOpenName
	case play.KanClosed:
		return kanClosedName
	case play.KanAdded:
		return kanAddedName
	}

	return ""
}
