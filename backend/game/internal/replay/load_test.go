package replay_test

import (
	"errors"
	"reflect"
	"slices"
	"testing"

	"github.com/google/go-cmp/cmp"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
	"github.com/MahjongRepository/ronin/backend/game/internal/messaging"
	"github.com/MahjongRepository/ronin/backend/game/internal/replay"
	"github.com/MahjongRepository/ronin/backend/game/internal/wire"
)

func with(m wire.Map, k wire.Key, v wire.Value) wire.Map {
	edited := make(wire.Map, 0, len(m))
	for _, f := range m {
		if f.Key == k {
			f.Value = v
		}

		edited = append(edited, f)
	}

	return edited
}

func TestLoad_WhenTheGameStartIsNotOfThisServersRules_ShouldRefuseItsRecord(t *testing.T) {
	start := messaging.ReplayGameStartedPayload(play.GameStarted{}, testRoster, engine.Seed{7})
	players, _ := start.Get(wire.KeyPlayers)
	twiceSeated := append(wire.Array{}, players.(wire.Array)...)
	twiceSeated[1] = with(twiceSeated[1].(wire.Map), wire.KeySeat, wire.Int(0))
	sanma := messaging.ReplayGameStartedPayload(play.GameStarted{Ruleset: play.RulesetRonin3P}, testRoster, engine.Seed{7})
	sanmaPlayers, _ := sanma.Get(wire.KeyPlayers)
	withoutMode := slices.DeleteFunc(slices.Clone(sanma), func(f wire.Field) bool { return f.Key == wire.KeyGameMode })

	cases := []struct {
		name  string
		start wire.Map
	}{
		{"a migrated game's rules profile", with(start, wire.KeyGameSettings, wire.StrMap{
			{Key: "id", Value: wire.Int(wire.MigratedRulesProfileID)}, {Key: "overrides", Value: wire.StrMap{}},
		})},
		{"another randomness scheme", with(start, wire.KeyRNGVersion, wire.Str("mt19937"))},
		{"a seat named twice", with(start, wire.KeyPlayers, twiceSeated)},
		{"a draw in its place", messaging.ReplayDrawPayload(play.Drew{}, 0)},
		{"a hanchan profile with a tonpusen's type", with(start, wire.KeyGameType, wire.Int(wire.GameTonpusen))},
		{"an unknown game mode", with(sanma, wire.KeyGameMode, wire.Int(2))},
		{"a sanma profile without its mode", withoutMode},
		{"a four-player profile with a mode", append(slices.Clone(start), wire.Field{Key: wire.KeyGameMode, Value: wire.Int(wire.GameModeSanma)})},
		{"four players at a sanma table", with(sanma, wire.KeyPlayers, players)},
		{"three players at a four-player table", with(start, wire.KeyPlayers, sanmaPlayers)},
		{"a first dealer outside a sanma table", with(sanma, wire.KeyDealer, wire.Int(3))},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			content, err := messaging.EncodeReplayRecords([]wire.Map{c.start})
			if err != nil {
				t.Fatalf("EncodeReplayRecords error = %v", err)
			}

			_, err = replay.Load(content)
			if got, ok := errors.AsType[replay.LoadError](err); !ok || got.Record != 2 {
				t.Errorf("Load error = %v, want a LoadError at record 2", err)
			}
		})
	}
}

func TestLoad_WhenASanmaRecordNamesTheFourthSeat_ShouldRefuseThatRecord(t *testing.T) {
	outside := seat(t, 3)
	pon := play.MeldView{
		Kind: play.MeldPon, Tiles: []tile.TileID{id(t, 32), id(t, 33), id(t, 34)},
		Called: play.Some(id(t, 32)), From: play.Some(outside),
	}
	win := play.WinResult{Winner: seat(t, 1), Value: play.Yakuman{Count: 1}}
	winWithPon := win
	winWithPon.Melds = []play.MeldView{pon}

	cases := []struct {
		name    string
		ruleset play.Ruleset
		event   play.Event
	}{
		{"a discard", play.RulesetRonin3P, play.Discarded{Seat: outside}},
		{"a nuki of its own", play.RulesetRonin3P, play.NukiDeclared{Seat: outside, Tile: id(t, 120)}},
		{"a pon of its discard", play.RulesetRonin3P, play.Called{Seat: seat(t, 0), Meld: pon}},
		{"a shown pon of its discard", play.RulesetRonin3P, play.RoundEnded{Result: play.Tsumo{Win: winWithPon}}},
		{"a score of its own", play.RulesetRonin4P, play.RoundEnded{Result: play.Tsumo{Win: win}}},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			record, err := messaging.EventPayload(c.event, func() messaging.Table {
				return messaging.Table{Record: play.SeatRecord{Ruleset: c.ruleset, RiichiStickValue: 1000}}
			})
			if err != nil {
				t.Fatalf("EventPayload error = %v", err)
			}

			start := messaging.ReplayGameStartedPayload(play.GameStarted{Ruleset: play.RulesetRonin3P}, testRoster, engine.Seed{7})
			content, err := messaging.EncodeReplayRecords([]wire.Map{start, record})
			if err != nil {
				t.Fatalf("EncodeReplayRecords error = %v", err)
			}

			_, err = replay.Load(content)
			if got, ok := errors.AsType[replay.LoadError](err); !ok || got.Record != 3 {
				t.Errorf("Load error = %v, want a LoadError at record 3", err)
			}
		})
	}
}

func TestLoad_WhenALaterRecordDoesNotFitTheGamesTable_ShouldRefuseThatRecord(t *testing.T) {
	seed := engine.Seed{7}
	records := recordSteps(t, seed, playGameUnder(t, play.RulesetRonin3P, seed))
	packedAsTsumogiriDiscard := func(draw wire.Map) wire.Map {
		packed, _ := draw.Int(wire.KeyPackedMove)
		return with(draw, wire.KeyPackedMove, wire.Int(packed+tile.MaxSeats*tile.TileIDCount))
	}
	withTheFirstTwice := func(k wire.Key) func(wire.Map) wire.Map {
		return func(record wire.Map) wire.Map {
			raw, _ := record.Get(k)
			entries := slices.Clone(raw.(wire.Array))
			entries[1] = entries[0]
			return with(record, k, entries)
		}
	}

	cases := []struct {
		name  string
		event wire.EventType
		edit  func(wire.Map) wire.Map
	}{
		{"a draw packed as a discard", wire.EventDraw, packedAsTsumogiriDiscard},
		{"a deal of one seat twice", wire.EventRoundStarted, withTheFirstTwice(wire.KeyPlayers)},
		{"a deal short of a seat", wire.EventRoundStarted, func(deal wire.Map) wire.Map {
			raw, _ := deal.Get(wire.KeyPlayers)
			return with(deal, wire.KeyPlayers, raw.(wire.Array)[1:])
		}},
		{"standings of one seat twice", wire.EventGameEnd, withTheFirstTwice(wire.KeyStandings)},
		{"a game mode past the game start", wire.EventDiscard, func(discard wire.Map) wire.Map {
			return append(slices.Clone(discard), wire.Field{Key: wire.KeyGameMode, Value: wire.Int(wire.GameModeSanma)})
		}},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			edited := slices.Clone(records)
			at := slices.IndexFunc(edited, func(m wire.Map) bool {
				event, _ := m.Int(wire.KeyEventType)
				return event == int(c.event)
			})
			edited[at] = c.edit(edited[at])
			content, err := messaging.EncodeReplayRecords(edited)
			if err != nil {
				t.Fatalf("EncodeReplayRecords error = %v", err)
			}

			_, err = replay.Load(content)
			if got, ok := errors.AsType[replay.LoadError](err); !ok || got.Record != at+2 {
				t.Errorf("Load error = %v, want a LoadError at record %d", err, at+2)
			}
		})
	}
}

func TestLoad_WhenARonRobsAClosedKan_ShouldNameTheKanByTheRobbedCopy(t *testing.T) {
	robbedCopy := id(t, 35)
	kan := play.Called{Seat: seat(t, 1), Meld: play.MeldView{
		Kind: play.MeldClosedKan, Tiles: []tile.TileID{id(t, 32), id(t, 33), id(t, 34), robbedCopy},
	}}
	robbed := play.RoundEnded{Result: play.Ron{Discarder: seat(t, 1), Wins: []play.WinResult{{
		Winner: seat(t, 2), Loser: play.Some(seat(t, 1)), WinTile: robbedCopy, Value: play.Yakuman{Count: 1},
	}}}}
	table := func() messaging.Table {
		return messaging.Table{Roster: testRoster, Record: play.SeatRecord{RiichiStickValue: 1000}}
	}
	records := []wire.Map{messaging.ReplayGameStartedPayload(play.GameStarted{}, testRoster, engine.Seed{7})}
	for _, event := range []play.Event{kan, robbed} {
		record, err := messaging.EventPayload(event, table)
		if err != nil {
			t.Fatalf("EventPayload(%T) error = %v", event, err)
		}

		records = append(records, record)
	}

	loaded := loadRecords(t, records)

	want := []replay.SeatAction{
		{Seat: seat(t, 1), Action: play.KanAction(play.KanClosed, robbedCopy)},
		{Seat: seat(t, 2), Action: play.RonAction()},
	}
	if diff := cmp.Diff(want, loaded.Actions, cmp.Exporter(func(reflect.Type) bool { return true })); diff != "" {
		t.Errorf("Load actions (-want +got):\n%s", diff)
	}
}
