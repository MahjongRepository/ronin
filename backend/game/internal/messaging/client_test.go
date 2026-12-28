package messaging_test

import (
	"errors"
	"strings"
	"testing"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
	"github.com/MahjongRepository/ronin/backend/game/internal/messaging"
	"github.com/MahjongRepository/ronin/backend/game/internal/wire"
)

func gameAction(action messaging.GameAction, fields ...wire.Field) wire.Map {
	return append(wire.Map{
		{Key: wire.KeyEventType, Value: wire.Int(messaging.ClientGameAction)},
		{Key: wire.KeyWaitID, Value: wire.Int(4)},
		{Key: wire.KeyAction, Value: wire.Int(action)},
	}, fields...)
}

func tileField(n int) wire.Field {
	return wire.Field{Key: wire.KeyTileID, Value: wire.Int(n)}
}

func heldField(values ...wire.Value) wire.Field {
	return wire.Field{Key: wire.KeySequenceTiles, Value: wire.Array(values)}
}

func kanTypeField(name string) wire.Field {
	return wire.Field{Key: wire.KeyActionKanType, Value: wire.Str(name)}
}

func ticketMessage(typ messaging.ClientMessageType, ticket string) wire.Map {
	return wire.Map{
		{Key: wire.KeyEventType, Value: wire.Int(typ)},
		{Key: wire.KeyGameTicket, Value: wire.Str(ticket)},
	}
}

func isInvalidMessage(err error) bool {
	_, isType := errors.AsType[messaging.InvalidMessageError](err)
	return isType
}

func TestParseClientMessage_WhenAGameActionIsWellFormed_ShouldCarryItsEngineActionAndCalledTile(t *testing.T) {
	for _, c := range []struct {
		name    string
		message wire.Map
		want    messaging.GameActionMessage
	}{
		{"discard", gameAction(messaging.GameActionDiscard, tileField(135)), messaging.GameActionMessage{
			Action: messaging.GameActionDiscard, WaitID: 4, Play: play.Some(play.DiscardAction(id(t, 135))),
		}},
		{"riichi", gameAction(messaging.GameActionRiichi, tileField(8)), messaging.GameActionMessage{
			Action: messaging.GameActionRiichi, WaitID: 4, Play: play.Some(play.RiichiAction(id(t, 8))),
		}},
		{"pon", gameAction(messaging.GameActionPon, tileField(40), heldField(wire.Int(41), wire.Int(42))), messaging.GameActionMessage{
			Action: messaging.GameActionPon, WaitID: 4,
			Play: play.Some(play.PonAction([2]tile.TileID{id(t, 41), id(t, 42)})), Called: play.Some(id(t, 40)),
		}},
		{"chi", gameAction(messaging.GameActionChi, tileField(40), heldField(wire.Int(44), wire.Int(48))), messaging.GameActionMessage{
			Action: messaging.GameActionChi, WaitID: 4,
			Play: play.Some(play.ChiAction([2]tile.TileID{id(t, 44), id(t, 48)})), Called: play.Some(id(t, 40)),
		}},
		{"open kan", gameAction(messaging.GameActionKan, tileField(8), kanTypeField("open")), messaging.GameActionMessage{
			Action: messaging.GameActionKan, WaitID: 4, Play: play.Some(play.KanAction(play.KanOpen, id(t, 8))),
			Called: play.Some(id(t, 8)),
		}},
		{"closed kan", gameAction(messaging.GameActionKan, tileField(8), kanTypeField("closed")), messaging.GameActionMessage{
			Action: messaging.GameActionKan, WaitID: 4, Play: play.Some(play.KanAction(play.KanClosed, id(t, 8))),
		}},
		{"added kan", gameAction(messaging.GameActionKan, tileField(8), kanTypeField("added")), messaging.GameActionMessage{
			Action: messaging.GameActionKan, WaitID: 4, Play: play.Some(play.KanAction(play.KanAdded, id(t, 8))),
		}},
		{"nuki", gameAction(10, tileField(120)), messaging.GameActionMessage{
			Action: messaging.GameActionNuki, WaitID: 4, Play: play.Some(play.NukiAction(id(t, 120))),
		}},
		{"pass with stray fields", gameAction(messaging.GameActionPass, tileField(999), heldField()), messaging.GameActionMessage{
			Action: messaging.GameActionPass, WaitID: 4, Play: play.Some(play.PassAction()),
		}},
		{"confirm round", gameAction(messaging.GameActionConfirmRound), messaging.GameActionMessage{
			Action: messaging.GameActionConfirmRound, WaitID: 4,
		}},
	} {
		t.Run(c.name, func(t *testing.T) {
			got, err := messaging.ParseClientMessage(c.message)
			if err != nil || got != c.want {
				t.Errorf("%s: ParseClientMessage = %+v, %v; want %+v", c.name, got, err, c.want)
			}
		})
	}
}

func TestParseClientMessage_WhenAGameActionIsMalformed_ShouldRefuseIt(t *testing.T) {
	for _, c := range []struct {
		name    string
		message wire.Map
	}{
		{"no wait id", wire.Map{
			{Key: wire.KeyEventType, Value: wire.Int(messaging.ClientGameAction)},
			{Key: wire.KeyAction, Value: wire.Int(messaging.GameActionPass)},
		}},
		{"string wait id", withWaitID(gameAction(messaging.GameActionPass), wire.Str("3"))},
		{"float wait id", withWaitID(gameAction(messaging.GameActionPass), wire.Float(3))},
		{"negative wait id", withWaitID(gameAction(messaging.GameActionPass), wire.Int(-1))},
		{"unknown action", gameAction(99)},
		{"discard without a tile", gameAction(messaging.GameActionDiscard)},
		{"string tile", gameAction(messaging.GameActionDiscard, wire.Field{Key: wire.KeyTileID, Value: wire.Str("5")})},
		{"float tile", gameAction(messaging.GameActionDiscard, wire.Field{Key: wire.KeyTileID, Value: wire.Float(5)})},
		{"negative tile", gameAction(messaging.GameActionDiscard, tileField(-1))},
		{"tile above 135", gameAction(messaging.GameActionDiscard, tileField(136))},
		{"kan without a kan type", gameAction(messaging.GameActionKan, tileField(8))},
		{"kan of an unknown type", gameAction(messaging.GameActionKan, tileField(8), kanTypeField("closed_kan"))},
		{"pon without held tiles", gameAction(messaging.GameActionPon, tileField(40))},
		{"chi with one held tile", gameAction(messaging.GameActionChi, tileField(40), heldField(wire.Int(44)))},
		{"chi with a boolean held tile", gameAction(messaging.GameActionChi, tileField(40), heldField(wire.Bool(true), wire.Int(42)))},
		{"chi with a held tile out of range", gameAction(messaging.GameActionChi, tileField(0), heldField(wire.Int(4), wire.Int(200)))},
	} {
		t.Run(c.name, func(t *testing.T) {
			got, err := messaging.ParseClientMessage(c.message)
			if !isInvalidMessage(err) {
				t.Errorf("%s: ParseClientMessage = %+v, %v; want an InvalidMessageError", c.name, got, err)
			}
		})
	}
}

func TestParseClientMessage_WhenASessionMessageIsMalformedOrUnknown_ShouldRefuseIt(t *testing.T) {
	for _, c := range []struct {
		name    string
		message wire.Map
	}{
		{"no type", wire.Map{{Key: wire.KeyGameTicket, Value: wire.Str("some-ticket")}}},
		{"unknown type", ticketMessage(99, "some-ticket")},
		{"ping", wire.Map{{Key: wire.KeyEventType, Value: wire.Int(messaging.ClientPing)}}},
		{"reconnect without a ticket", wire.Map{{Key: wire.KeyEventType, Value: wire.Int(messaging.ClientReconnect)}}},
		{"join with an empty ticket", ticketMessage(messaging.ClientJoinGame, "")},
		{"join with a ticket over 2000 characters", ticketMessage(messaging.ClientJoinGame, strings.Repeat("a", 2001))},
		{"join with a claim id but no seat version", wire.Map{
			{Key: wire.KeyEventType, Value: wire.Int(messaging.ClientJoinGame)},
			{Key: wire.KeyGameTicket, Value: wire.Str("some-ticket")},
			{Key: wire.KeyClaimID, Value: wire.Str("claim-a")},
		}},
		{"join with a negative seat version", claimMessage(messaging.ClientJoinGame, wire.Int(-1), wire.Str("claim-a"))},
		{"reconnect with an empty claim id", claimMessage(messaging.ClientReconnect, wire.Int(0), wire.Str(""))},
		{"join with a mistyped seat claim", claimMessage(messaging.ClientJoinGame, wire.Str("0"), wire.Int(7))},
		{"sticker with a string id", stickerMessage(wire.Str("3"))},
		{"sticker with a zero id", stickerMessage(wire.Int(0))},
		{"decision step without a wait id", wire.Map{{Key: wire.KeyEventType, Value: wire.Int(messaging.ClientDecisionStep)}}},
		{"freeze of an unknown cause", freezeMessage("tab", wire.Int(3000), "recovered", 0)},
		{"freeze of an unknown outcome", freezeMessage("page", wire.Int(3000), "ended", 0)},
		{"freeze of no time", freezeMessage("page", wire.Int(0), "recovered", 0)},
		{"freeze over an hour", freezeMessage("page", wire.Int(3_600_001), "recovered", 0)},
		{"freeze of a float time", freezeMessage("page", wire.Float(3000), "recovered", 0)},
		{"network freeze naming no link", freezeMessage("network", wire.Int(3000), "recovered", 0)},
		{"network freeze of an unknown link", withField(freezeMessage("network", wire.Int(3000), "recovered", 0), wire.KeyFreezeLink, wire.Str("wet"))},
		{"page freeze naming a link", withField(freezeMessage("page", wire.Int(3000), "recovered", 0), wire.KeyFreezeLink, wire.Str("dead"))},
		{"freeze that ended in the future", withFreezeAge(-1)},
		{"freeze that ended over a day ago", withFreezeAge(86_400_001)},
		{"freeze omitting a negative count", freezeMessage("page", wire.Int(3000), "recovered", -1)},
	} {
		t.Run(c.name, func(t *testing.T) {
			got, err := messaging.ParseClientMessage(c.message)
			if !isInvalidMessage(err) {
				t.Errorf("%s: ParseClientMessage = %v, %v; want an InvalidMessageError", c.name, got, err)
			}
		})
	}
}

func TestParseClientMessage_WhenADecisionStepNamesItsWait_ShouldCarryTheWaitID(t *testing.T) {
	got, err := messaging.ParseClientMessage(wire.Map{
		{Key: wire.KeyEventType, Value: wire.Int(12)},
		{Key: wire.KeyWaitID, Value: wire.Int(4)},
	})
	if want := (messaging.DecisionStepMessage{WaitID: 4}); err != nil || got != want {
		t.Errorf("ParseClientMessage = %+v, %v; want %+v", got, err, want)
	}
}

func stickerMessage(id wire.Value) wire.Map {
	return wire.Map{
		{Key: wire.KeyEventType, Value: wire.Int(messaging.ClientSticker)},
		{Key: wire.KeySticker, Value: id},
	}
}

func freezeMessage(cause string, millis wire.Value, outcome string, omitted int) wire.Map {
	return wire.Map{
		{Key: wire.KeyEventType, Value: wire.Int(messaging.ClientFreeze)},
		{Key: wire.KeyFreezeCause, Value: wire.Str(cause)},
		{Key: wire.KeyFreezeMillis, Value: millis},
		{Key: wire.KeyFreezeOutcome, Value: wire.Str(outcome)},
		{Key: wire.KeyFreezesOmitted, Value: wire.Int(omitted)},
		{Key: wire.KeyFreezeEndedAgo, Value: wire.Int(0)},
	}
}

func withField(m wire.Map, key wire.Key, value wire.Value) wire.Map {
	return append(m, wire.Field{Key: key, Value: value})
}

func withFreezeAge(millis int) wire.Map {
	m := freezeMessage("page", wire.Int(3000), "recovered", 0)
	m[len(m)-1].Value = wire.Int(millis)
	return m
}

func claimMessage(typ messaging.ClientMessageType, version, id wire.Value) wire.Map {
	return wire.Map{
		{Key: wire.KeyEventType, Value: wire.Int(typ)},
		{Key: wire.KeyGameTicket, Value: wire.Str("some-ticket")},
		{Key: wire.KeySeatVersion, Value: version},
		{Key: wire.KeyClaimID, Value: id},
	}
}
