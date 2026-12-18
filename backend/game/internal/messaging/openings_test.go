package messaging_test

import (
	"reflect"
	"slices"
	"testing"

	"github.com/google/go-cmp/cmp"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
	"github.com/MahjongRepository/ronin/backend/game/internal/messaging"
	"github.com/MahjongRepository/ronin/backend/game/internal/wire"
)

func exportAll() cmp.Option {
	return cmp.Exporter(func(reflect.Type) bool { return true })
}

func held(t *testing.T, a, b int) [2]tile.TileID {
	t.Helper()
	return [2]tile.TileID{id(t, a), id(t, b)}
}

func TestBuildOpening_WhenARonCallerMayAlsoMeld_ShouldSendARonPromptListingItsMelds(t *testing.T) {
	decision := play.Decision{
		Seat:    seat(t, 2),
		Context: play.Call{Tile: id(t, 42), From: seat(t, 1), Source: play.SourceDiscard},
		Legal: []play.Action{
			play.RonAction(), play.KanAction(play.KanOpen, id(t, 42)), play.PonAction(held(t, 41, 43)),
			play.ChiAction(held(t, 36, 40)), play.ChiAction(held(t, 40, 48)), play.PassAction(),
		},
		Default: play.PassAction(),
	}

	assertMap(t, "ron prompt", messaging.BuildOpening(decision).Payload, wire.Map{
		{Key: wire.KeyEventType, Value: wire.Int(3)},
		{Key: wire.KeyCallType, Value: wire.Int(0)},
		{Key: wire.KeyTileID, Value: wire.Int(42)},
		{Key: wire.KeyFromSeat, Value: wire.Int(1)},
		{Key: wire.KeyCallerSeat, Value: wire.Int(2)},
		{Key: wire.KeyAvailableCalls, Value: wire.Array{
			wire.Map{{Key: wire.KeyCallType, Value: wire.Int(2)}},
			wire.Map{{Key: wire.KeyCallType, Value: wire.Int(0)}, {Key: wire.KeyCallOptions, Value: wire.Array{intArray(41, 43)}}},
			wire.Map{{Key: wire.KeyCallType, Value: wire.Int(1)}, {Key: wire.KeyCallOptions, Value: wire.Array{intArray(36, 40), intArray(40, 48)}}},
		}},
	})
}

func TestPlaceOpenings_ShouldReplaceTheOpenedDrawAndPutEveryOtherOpeningAfterTheEvents(t *testing.T) {
	discard := play.Emitted{To: play.ToAll(), Event: play.Discarded{Seat: seat(t, 0), Tile: id(t, 1)}}
	drawToTwo := play.Emitted{To: play.ToSeat(seat(t, 2)), Event: play.Drew{Seat: seat(t, 2), Tile: id(t, 2)}}
	drawToOne := play.Emitted{To: play.ToSeat(seat(t, 1)), Event: play.Drew{Seat: seat(t, 1), Tile: id(t, 3)}}
	furiten := play.Emitted{To: play.ToSeat(seat(t, 3)), Event: play.FuritenChanged{Seat: seat(t, 3), Furiten: true}}
	turn := messaging.Opening{Seat: seat(t, 1), Payload: wire.Map{{Key: wire.KeyEventType, Value: wire.Int(1)}}, ReplacesDraw: true}
	prompt := messaging.Opening{Seat: seat(t, 3), Payload: wire.Map{{Key: wire.KeyEventType, Value: wire.Int(3)}}}

	placed := slices.Collect(messaging.PlaceOpenings([]play.Emitted{discard, drawToTwo, drawToOne, furiten}, []messaging.Opening{turn, prompt}))
	unfuriten := slices.Collect(messaging.PlaceOpenings([]play.Emitted{discard}, []messaging.Opening{prompt}))

	want := []messaging.Placed{
		{Event: discard},
		{Event: drawToTwo},
		{Opening: play.Some(turn)},
		{Event: furiten},
		{Opening: play.Some(prompt)},
	}
	if diff := cmp.Diff(want, placed, exportAll()); diff != "" {
		t.Errorf("placed (-want +got):\n%s", diff)
	}

	if diff := cmp.Diff([]messaging.Placed{{Event: discard}, {Opening: play.Some(prompt)}}, unfuriten,
		exportAll()); diff != "" {
		t.Errorf("placed without furiten (-want +got):\n%s", diff)
	}
}
