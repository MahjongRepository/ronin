package messaging

import (
	"iter"
	"slices"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
	"github.com/MahjongRepository/ronin/backend/game/internal/wire"
)

type Opening struct {
	Seat         tile.Seat
	Payload      wire.Map
	ReplacesDraw bool
}

func BuildOpening(decision play.Decision) Opening {
	switch context := decision.Context.(type) {
	case play.TurnAfterDraw:
		payload := wire.Map{
			{Key: wire.KeyEventType, Value: wire.Int(wire.EventDraw)},
			{Key: wire.KeyPackedMove, Value: wire.Int(wire.PackDraw(decision.Seat, context.Drawn))},
		}
		if offers := drawOffers(decision.Legal); len(offers) > 0 {
			payload = append(payload, wire.Field{Key: wire.KeyAvailableActions, Value: offers})
		}

		return Opening{Seat: decision.Seat, Payload: payload, ReplacesDraw: true}
	case play.TurnAfterCall:
		return Opening{Seat: decision.Seat, Payload: wire.Map{
			{Key: wire.KeyEventType, Value: wire.Int(wire.EventTurn)},
			{Key: wire.KeyKuikaeTiles, Value: kindsValue(context.Kuikae)},
		}}
	case play.Call:
		return Opening{Seat: decision.Seat, Payload: callPrompt(decision, context)}
	}

	return Opening{Seat: decision.Seat}
}

func callPrompt(decision play.Decision, context play.Call) wire.Map {
	payload := wire.Map{
		{Key: wire.KeyEventType, Value: wire.Int(wire.EventCallPrompt)},
		{Key: wire.KeyCallType, Value: wire.Int(callTypeOf(decision, context))},
		{Key: wire.KeyTileID, Value: tileValue(context.Tile)},
		{Key: wire.KeyFromSeat, Value: seatValue(context.From)},
	}
	switch context.Source {
	case play.SourceAddedKan:
		payload = append(payload, wire.Field{Key: wire.KeyKanType, Value: wire.Str(kanName(play.KanAdded))})
	case play.SourceClosedKan:
		payload = append(payload, wire.Field{Key: wire.KeyKanType, Value: wire.Str(kanName(play.KanClosed))})
	case play.SourceDiscard, play.SourceNuki:
	}

	payload = append(payload, wire.Field{Key: wire.KeyCallerSeat, Value: seatValue(decision.Seat)})
	if calls := availableCalls(decision.Legal); len(calls) > 0 {
		payload = append(payload, wire.Field{Key: wire.KeyAvailableCalls, Value: calls})
	}

	return payload
}

func callTypeOf(decision play.Decision, context play.Call) wire.CallType {
	switch context.Source {
	case play.SourceAddedKan, play.SourceClosedKan:
		return wire.CallChankan
	case play.SourceNuki:
		return wire.CallNuki
	case play.SourceDiscard:
	}

	if slices.Contains(decision.Legal, play.RonAction()) {
		return wire.CallRon
	}

	return wire.CallMeld
}

func tilesOfKind(legal []play.Action, kind play.ActionKind) []tile.TileID {
	var tiles []tile.TileID
	for _, action := range legal {
		if id, ok := action.Tile(); ok && action.Kind() == kind {
			tiles = append(tiles, id)
		}
	}

	return tiles
}

func drawOffers(legal []play.Action) wire.Array {
	var offers wire.Array
	if riichi := tilesOfKind(legal, play.ActionRiichi); len(riichi) > 0 {
		offers = append(offers, offer(wire.ActionRiichi, tilesValue(riichi)))
	}

	if slices.Contains(legal, play.TsumoAction()) {
		offers = append(offers, offer(wire.ActionTsumo, nil))
	}

	if kinds := kanKinds(legal, play.KanClosed); len(kinds) > 0 {
		offers = append(offers, offer(wire.ActionKan, kinds))
	}

	if kinds := kanKinds(legal, play.KanAdded); len(kinds) > 0 {
		offers = append(offers, offer(wire.ActionAddedKan, kinds))
	}

	if norths := tilesOfKind(legal, play.ActionNuki); len(norths) > 0 {
		offers = append(offers, offer(wire.ActionNuki, tilesValue(norths)))
	}

	if slices.Contains(legal, play.KyuushuAction()) {
		offers = append(offers, offer(wire.ActionKyuushu, nil))
	}

	return offers
}

func offer(action wire.PlayerAction, tiles wire.Array) wire.Map {
	m := wire.Map{{Key: wire.KeyAction, Value: wire.Int(action)}}
	if tiles != nil {
		m = append(m, wire.Field{Key: wire.KeyTiles, Value: tiles})
	}

	return m
}

func kanKinds(legal []play.Action, kind play.KanKind) wire.Array {
	var kinds wire.Array
	for _, action := range legal {
		declared, isKan := action.Kan()
		id, _ := action.Tile()
		if isKan && declared == kind {
			kinds = append(kinds, wire.Int(id.Kind()))
		}
	}

	return kinds
}

func availableCalls(legal []play.Action) wire.Array {
	var pons, chis wire.Array
	for _, action := range legal {
		held, ok := action.Held()
		switch {
		case ok && action.Kind() == play.ActionPon:
			pons = append(pons, tilesValue(held[:]))
		case ok && action.Kind() == play.ActionChi:
			chis = append(chis, tilesValue(held[:]))
		}
	}

	var calls wire.Array
	if len(kanKinds(legal, play.KanOpen)) > 0 {
		calls = append(calls, wire.Map{{Key: wire.KeyCallType, Value: wire.Int(wire.MeldCallOpenKan)}})
	}

	for _, option := range []struct {
		call    wire.MeldCallType
		options wire.Array
	}{{wire.MeldCallPon, pons}, {wire.MeldCallChi, chis}} {
		if len(option.options) > 0 {
			calls = append(calls, wire.Map{
				{Key: wire.KeyCallType, Value: wire.Int(option.call)},
				{Key: wire.KeyCallOptions, Value: option.options},
			})
		}
	}
	return calls
}

type Placed struct {
	Event   play.Emitted
	Opening play.Option[Opening]
}

func PlaceOpenings(events []play.Emitted, openings []Opening) iter.Seq[Placed] {
	return func(yield func(Placed) bool) {
		var draws [tile.MaxSeats]play.Option[Opening]
		for _, o := range openings {
			if o.ReplacesDraw {
				draws[o.Seat.Index()] = play.Some(o)
			}
		}

		for _, e := range events {
			placed := Placed{Event: e}
			if drew, ok := e.Event.(play.Drew); ok && draws[drew.Seat.Index()].OK {
				placed = Placed{Opening: draws[drew.Seat.Index()]}
			}

			if !yield(placed) {
				return
			}
		}

		for _, o := range openings {
			if !o.ReplacesDraw && !yield(Placed{Opening: play.Some(o)}) {
				return
			}
		}
	}
}

func StampOpening(payload wire.Map, waitID int, bank Seconds, elapsed play.Option[float64]) wire.Map {
	stamps := []wire.Field{
		{Key: wire.KeyWaitElapsed, Value: wire.Float(elapsed.Value)},
		{Key: wire.KeyWaitID, Value: wire.Int(waitID)},
		{Key: wire.KeyBankSeconds, Value: bank.value()},
	}
	if !elapsed.OK {
		stamps = stamps[1:]
	}

	return withAll(payload, stamps...)
}

// StampNoYakuDiscards adds to a turn's opening the discards that leave its seat waits with no yaku,
// each as its kind and those waits' kinds after it; nothing when there are none.
func StampNoYakuDiscards(payload wire.Map, discards []play.NoYakuDiscard) wire.Map {
	if len(discards) == 0 {
		return payload
	}

	values := make(wire.Array, 0, len(discards))
	for _, d := range discards {
		values = append(values, kindsValue(slices.Insert(slices.Collect(d.Waits.All()), 0, d.Discard)))
	}

	return with(payload, wire.KeyNoYakuDiscards, values)
}

// StampNoYakuWaits adds to a seat's snapshot the waits of its hand with no yaku; nothing when there are none.
func StampNoYakuWaits(snapshot wire.Map, waits tile.Kinds) wire.Map {
	if waits.IsEmpty() {
		return snapshot
	}

	return with(snapshot, wire.KeyNoYakuWaits, kindsValue(slices.Collect(waits.All())))
}
