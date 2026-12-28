package bots

import (
	"bytes"
	"encoding/json"
	"math/rand/v2"
	"os"
	"path/filepath"
	"testing"

	"github.com/google/go-cmp/cmp"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
)

func TestWire_WhenATranscriptIsReadAndWrittenBack_ShouldEqualIt(t *testing.T) {
	for _, name := range []string{"4p.jsonl", "sanma.jsonl"} {
		transcript, err := os.ReadFile(filepath.Join("testdata", name))
		if err != nil {
			t.Fatal(err)
		}

		for line := range bytes.Lines(transcript) {
			exchange := strictly[struct{ Request, Reply json.RawMessage }](t, line)
			var request any
			switch typeOf(t, exchange.Request) {
			case "hello":
				request = strictly[helloRequest](t, exchange.Request)
				strictly[helloReply](t, exchange.Reply)
			case "decide":
				decide := decodeDecide(t, exchange.Request)
				request = decide
				err = strictly[decideReply](t, exchange.Reply).check(len(decide.Decision.Legal))
				if err != nil {
					t.Errorf("%s: reply %s: %v", name, exchange.Reply, err)
				}
			case "release":
				request = strictly[releaseRequest](t, exchange.Request)
				strictly[releaseReply](t, exchange.Reply)
			}

			if diff := cmp.Diff(generic(t, exchange.Request), generic(t, encode(t, request))); diff != "" {
				t.Errorf("%s: request written back (-read +written):\n%s", name, diff)
			}
		}
	}
}

func TestFeedQuestion_WhenASeatHasDrawnAndCalled_ShouldTellItsHandAndDecisionAsTheProtocolSays(t *testing.T) {
	start, _ := play.VaryStartingScore(35000)
	ruleset := play.RulesetRonin4PTonpusen.With(start | play.VariationNoTobi)
	callEverything := func(decision play.Decision) play.Action {
		for _, action := range decision.Legal {
			if action.Kind() == play.ActionPon || action.Kind() == play.ActionChi {
				return action
			}
		}

		return decision.Default
	}

	var asked decideRequest
	playFed(t, ruleset, engine.Seed{1, 3}, callEverything, func(at step) bool {
		_, afterCall := at.decision.Context.(play.TurnAfterCall)
		asked = at.feeds[at.seat.Index()].Question(at.decision).request(0)
		return !afterCall
	})

	want, err := os.ReadFile(filepath.Join("testdata", "after_call.json"))
	if err != nil {
		t.Fatal(err)
	}

	if diff := cmp.Diff(generic(t, want), generic(t, encode(t, asked))); diff != "" {
		t.Errorf("request (-want +got):\n%s", diff)
	}
}

func TestWire_WhenDecisionsAndRulesetsAreProjected_ShouldNameThemAsTheProtocolSays(t *testing.T) {
	id := func(n int) tile.TileID {
		out, ok := tile.NewTileID(n)
		if !ok {
			t.Fatalf("no tile %d", n)
		}

		return out
	}
	from, _ := tile.NewSeat(2)
	robbing := func(source play.CallSource, n int) wireDecision {
		return decisionOf(play.Decision{
			Context: play.Call{Tile: id(n), From: from, Source: source},
			Legal:   []play.Action{play.RonAction(), play.PassAction()},
			Default: play.PassAction(),
		})
	}

	tests := []struct {
		name string
		got  any
		want string
	}{
		{
			"draw",
			decisionOf(play.Decision{
				Context: play.TurnAfterDraw{Drawn: id(77), Rinshan: true},
				Legal: []play.Action{
					play.DiscardAction(id(77)), play.RiichiAction(id(30)), play.TsumoAction(), play.KyuushuAction(),
					play.KanAction(play.KanClosed, id(8)), play.KanAction(play.KanAdded, id(116)),
				},
				Default: play.DiscardAction(id(77)),
			}),
			`{"context":{"type":"draw","tile":77,"rinshan":true,"haitei":false},
			  "legal":[{"kind":"discard","tiles":[77]},{"kind":"riichi","tiles":[30]},{"kind":"tsumo"},{"kind":"kyuushu"},
			    {"kind":"closed_kan","tiles":[8]},{"kind":"added_kan","tiles":[116]}],
			  "default":{"kind":"discard","tiles":[77]}}`,
		},
		{
			"call on a discard",
			decisionOf(play.Decision{
				Context: play.Call{Tile: id(52), From: from, Source: play.SourceDiscard, Houtei: true},
				Legal: []play.Action{
					play.RonAction(), play.KanAction(play.KanOpen, id(52)), play.PonAction([2]tile.TileID{id(53), id(54)}),
					play.ChiAction([2]tile.TileID{id(48), id(57)}), play.PassAction(),
				},
				Default: play.PassAction(),
			}),
			`{"context":{"type":"call","tile":52,"from":2,"source":"discard","houtei":true},
			  "legal":[{"kind":"ron"},{"kind":"open_kan","tiles":[52]},{"kind":"pon","tiles":[53,54]},
			    {"kind":"chi","tiles":[48,57]},{"kind":"pass"}],
			  "default":{"kind":"pass"}}`,
		},
		{
			"call on an added kan",
			robbing(play.SourceAddedKan, 40),
			`{"context":{"type":"call","tile":40,"from":2,"source":"added_kan","houtei":false},
			  "legal":[{"kind":"ron"},{"kind":"pass"}],"default":{"kind":"pass"}}`,
		},
		{
			"call on a closed kan",
			robbing(play.SourceClosedKan, 132),
			`{"context":{"type":"call","tile":132,"from":2,"source":"closed_kan","houtei":false},
			  "legal":[{"kind":"ron"},{"kind":"pass"}],"default":{"kind":"pass"}}`,
		},
		{
			"call on a nuki",
			robbing(play.SourceNuki, 121),
			`{"context":{"type":"call","tile":121,"from":2,"source":"nuki","houtei":false},
			  "legal":[{"kind":"ron"},{"kind":"pass"}],"default":{"kind":"pass"}}`,
		},
		{
			"sanma nuki",
			decisionOf(play.Decision{
				Context: play.TurnAfterDraw{Drawn: id(120), Haitei: true},
				Legal:   []play.Action{play.DiscardAction(id(120)), play.NukiAction(id(120))},
				Default: play.DiscardAction(id(120)),
			}),
			`{"context":{"type":"draw","tile":120,"rinshan":false,"haitei":true},
			  "legal":[{"kind":"discard","tiles":[120]},{"kind":"nuki","tiles":[120]}],
			  "default":{"kind":"discard","tiles":[120]}}`,
		},
		{"sanma hanchan", rulesetOf(play.RulesetRonin3P), `{"name":"3p"}`},
		{"sanma tonpusen", rulesetOf(play.RulesetRonin3PTonpusen), `{"name":"3p_tonpusen"}`},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			if diff := cmp.Diff(generic(t, []byte(tc.want)), generic(t, encode(t, tc.got))); diff != "" {
				t.Errorf("wire form (-protocol +got):\n%s", diff)
			}
		})
	}
}

func TestFeedFollow_WhenAGameIsPlayed_ShouldHoldNoTileItsSeatCannotSee(t *testing.T) {
	random := rand.New(rand.NewPCG(1, 1))
	pickAny := func(decision play.Decision) play.Action {
		return decision.Legal[random.IntN(len(decision.Legal))]
	}

	calls := 0
	var checked [tile.MaxSeats]progress
	playFed(t, play.RulesetRonin4PTonpusen, engine.Seed{1}, pickAny, func(at step) bool {
		for seat := range tile.FourPlayer.Seats() {
			feed, seen := at.feeds[seat.Index()], &checked[seat.Index()]
			if seen.round != feed.round {
				*seen = progress{round: feed.round}
			}

			visible := visibleTo(at.game.View(seat).Record)
			fresh := feed.hand[seen.events:]
			seen.events = len(feed.hand)
			for _, event := range fresh {
				if _, ok := event.(called); ok {
					calls++
				}

				for _, id := range tilesIn(generic(t, encode(t, event))) {
					if !visible[id] {
						t.Fatalf("seat %d holds %+v, but cannot see tile %d", seat.Index(), event, id)
					}
				}
			}
		}

		return true
	})

	if calls == 0 {
		t.Error("the game had no call, want one that shows melds")
	}
}

type step struct {
	game     engine.Game
	feeds    []*Feed
	seat     tile.Seat
	decision play.Decision
}

func playFed(
	t *testing.T, ruleset play.Ruleset, seed engine.Seed, choose func(play.Decision) play.Action, visit func(step) bool,
) {
	t.Helper()
	var feeds []*Feed
	for seat := range ruleset.Table().Seats() {
		feeds = append(feeds, NewFeed("g1", seat, Medium, ruleset))
	}

	game, events, err := engine.NewGame(engine.Setup{Ruleset: ruleset, Walls: play.Seeded{Seed: seed}})
	if err != nil {
		t.Fatal(err)
	}

	for {
		for _, feed := range feeds {
			feed.Follow(events)
		}

		var seat tile.Seat
		var refusal play.Option[play.Refusal]
		switch awaiting := game.Awaiting().(type) {
		case play.AwaitingDealt:
			game, events, refusal = game.Begin()
		case play.AwaitingRoundOver:
			game, events, refusal = game.DealNextRound()
		case play.AwaitingGameOver:
			return
		case play.AwaitingTurn, play.AwaitingCall:
			seat = firstAwaited(awaiting)
			decision, _ := game.Decision(seat)
			if !visit(step{game: game, feeds: feeds, seat: seat, decision: decision}) {
				return
			}

			game, events, refusal = game.Act(seat, choose(decision))
		}

		if refusal.OK {
			t.Fatalf("the engine refused a step of seat %d: %s", seat.Index(), refusal.Value.Code)
		}
	}
}

func firstAwaited(awaiting play.Awaiting) tile.Seat {
	if call, ok := awaiting.(play.AwaitingCall); ok {
		return call.Seats[0]
	}

	return awaiting.(play.AwaitingTurn).Seat
}

func visibleTo(record play.SeatRecord) map[int]bool {
	visible := map[int]bool{}
	see := func(tiles []tile.TileID) {
		for _, id := range tileIDs(tiles) {
			visible[id] = true
		}
	}

	see(record.Hand)
	see(record.DoraIndicators)
	for _, player := range record.Players {
		for _, discard := range player.River {
			see([]tile.TileID{discard.Tile})
		}

		for _, meld := range player.Melds {
			see(meld.Tiles)
		}
	}

	return visible
}

func tilesIn(event any) []int {
	fields, ok := event.(map[string]any)
	if !ok {
		return nil
	}

	ids := tilesIn(fields["meld"])
	for _, key := range []string{"tile", "called", "hand", "dora_indicators", "tiles"} {
		switch value := fields[key].(type) {
		case float64:
			ids = append(ids, int(value))
		case []any:
			for _, id := range value {
				ids = append(ids, int(id.(float64)))
			}
		}
	}

	return ids
}

func decodeDecide(t *testing.T, line []byte) decideRequest {
	t.Helper()
	read := strictly[struct {
		decideRequest
		Events   []json.RawMessage `json:"events"`
		Decision struct {
			wireDecision
			Context json.RawMessage `json:"context"`
		} `json:"decision"`
	}](t, line)
	request := read.decideRequest
	request.Decision = read.Decision.wireDecision
	request.Decision.Context = decodeTyped(t, read.Decision.Context)
	for _, event := range read.Events {
		request.Events = append(request.Events, decodeTyped(t, event))
	}

	return request
}

func decodeTyped(t *testing.T, value []byte) any {
	t.Helper()
	switch name := typeOf(t, value); name {
	case "round_started":
		return strictly[roundStarted](t, value)
	case "drew":
		return strictly[drew](t, value)
	case "drew_notice":
		return strictly[drewNotice](t, value)
	case "discarded":
		return strictly[discarded](t, value)
	case "riichi_deposited":
		return strictly[riichiDeposited](t, value)
	case "furiten_changed":
		return strictly[furitenChanged](t, value)
	case "called":
		return strictly[called](t, value)
	case "nuki_declared":
		return strictly[nukiDeclared](t, value)
	case "pao_assigned":
		return strictly[paoAssigned](t, value)
	case "dora_revealed":
		return strictly[doraRevealed](t, value)
	case "draw":
		return strictly[drawContext](t, value)
	case "after_call":
		return strictly[afterCallContext](t, value)
	case "call":
		return strictly[callContext](t, value)
	default:
		t.Fatalf("unknown type %q", name)
		return nil
	}
}

func typeOf(t *testing.T, value []byte) string {
	t.Helper()
	var typed struct{ Type string }
	err := json.Unmarshal(value, &typed)
	if err != nil {
		t.Fatal(err)
	}

	return typed.Type
}

func strictly[T any](t *testing.T, value []byte) T {
	t.Helper()
	var out T
	decoder := json.NewDecoder(bytes.NewReader(value))
	decoder.DisallowUnknownFields()
	err := decoder.Decode(&out)
	if err != nil {
		t.Fatalf("decode %s: %v", value, err)
	}

	return out
}

func encode(t *testing.T, value any) []byte {
	t.Helper()
	encoded, err := json.Marshal(value)
	if err != nil {
		t.Fatal(err)
	}

	return encoded
}

func generic(t *testing.T, value []byte) any {
	t.Helper()
	var out any
	err := json.Unmarshal(value, &out)
	if err != nil {
		t.Fatal(err)
	}

	return out
}
