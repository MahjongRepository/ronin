package messaging_test

import (
	"testing"

	"github.com/google/go-cmp/cmp"

	"github.com/MahjongRepository/ronin/backend/game_v2/engine"
	"github.com/MahjongRepository/ronin/backend/game_v2/engine/play"
	"github.com/MahjongRepository/ronin/backend/game_v2/engine/tile"
	"github.com/MahjongRepository/ronin/backend/game_v2/internal/messaging"
	"github.com/MahjongRepository/ronin/backend/game_v2/internal/wire"
)

type seatAction struct {
	seat   tile.Seat
	action play.Action
}

func recordsAfterDeal(t *testing.T, wall [tile.TileIDCount]tile.TileID, actions ...seatAction) []wire.Map {
	t.Helper()
	log := messaging.NewReplayLog(engine.Seed{}, testRoster())
	collect := func(g engine.Game, events []play.Emitted) {
		table := func() messaging.Table {
			return messaging.Table{Roster: testRoster(), Record: g.View(tile.Seats()[0]).Record}
		}
		if err := log.Collect(events, table); err != nil {
			t.Fatalf("Collect error = %v", err)
		}
	}

	g, events := newFixedGame(t, wall)
	collect(g, events)
	dealt := len(log.Records())
	for _, a := range actions {
		g, events = act(t, g, a.seat, a.action)
		collect(g, events)
	}

	return log.RecordsSince(dealt)
}

func twoRonsAndAPonWall(t *testing.T) ([tile.TileIDCount]tile.TileID, tile.TileID, [2]tile.TileID) {
	t.Helper()
	discarded := copies(t, 0, "6p")[0]
	pair := copies(t, 2, "66p")
	wall := fixedWall(t, [tile.SeatCount][]tile.TileID{
		copies(t, 3, "19m19s19p1234567z"),
		copies(t, 0, "234567m22678s78p"),
		copies(t, 1, "234567m33678s78p"),
		append(copies(t, 2, "19m19s19p1234z"), append(copies(t, 2, "5z"), pair...)...),
	}, []tile.TileID{discarded})
	return wall, discarded, [2]tile.TileID(pair)
}

func TestReplayLog_WhenAPonSettlesBeforeOrAfterTheRonPasses_ShouldRecordTheSameFuritenAheadOfTheMeld(t *testing.T) {
	wall, discarded, pair := twoRonsAndAPonWall(t)
	discard := seatAction{seat(t, 0), play.DiscardAction(discarded)}
	passOne := seatAction{seat(t, 1), play.PassAction()}
	passTwo := seatAction{seat(t, 2), play.PassAction()}
	pon := seatAction{seat(t, 3), play.PonAction(pair)}

	ponLast := recordsAfterDeal(t, wall, discard, passOne, passTwo, pon)
	ponFirst := recordsAfterDeal(t, wall, discard, pon, passTwo, passOne)

	if diff := cmp.Diff(ponLast, ponFirst); diff != "" {
		t.Errorf("records differ with the pon answered first (-last +first):\n%s", diff)
	}

	if len(ponLast) != 4 {
		t.Fatalf("records = %v, want the discard, two furiten lines and the meld", ponLast)
	}

	for i, s := range []int{1, 2} {
		assertMap(t, "furiten line", ponLast[1+i], wire.Map{
			{Key: wire.KeyEventType, Value: wire.Int(wire.EventFuriten)},
			{Key: wire.KeySeat, Value: wire.Int(s)},
			{Key: wire.KeyFuriten, Value: wire.Bool(true)},
		})
	}

	if got := field(t, ponLast[3], wire.KeyEventType); got != wire.Int(wire.EventMeld) {
		t.Errorf("record after the furiten lines has type %v, want the meld", got)
	}
}

func TestReplayLog_WhenASeatPassesBesideAnothersRon_ShouldRecordNoFuritenInEitherOrder(t *testing.T) {
	wall, discarded, _ := twoRonsAndAPonWall(t)
	discard := seatAction{seat(t, 0), play.DiscardAction(discarded)}
	ron := seatAction{seat(t, 1), play.RonAction()}
	pass := seatAction{seat(t, 2), play.PassAction()}

	ronFirst := recordsAfterDeal(t, wall, discard, ron, pass)
	passFirst := recordsAfterDeal(t, wall, discard, pass, ron)

	if diff := cmp.Diff(ronFirst, passFirst); diff != "" {
		t.Errorf("records differ with the pass answered first (-ron first +pass first):\n%s", diff)
	}

	var kinds []wire.Value
	for _, record := range ronFirst {
		kinds = append(kinds, field(t, record, wire.KeyEventType))
	}
	if diff := cmp.Diff([]wire.Value{wire.Int(wire.EventDiscard), wire.Int(wire.EventRoundEnd)}, kinds); diff != "" {
		t.Errorf("record types differ (-want +got):\n%s", diff)
	}
}
