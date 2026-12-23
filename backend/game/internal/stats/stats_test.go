package stats

import (
	"os"
	"testing"

	"github.com/google/go-cmp/cmp"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
	"github.com/MahjongRepository/ronin/backend/game/internal/wire"
	"github.com/MahjongRepository/ronin/backend/internal/playerstats"
)

const (
	rewrittenDir = "../wire/testdata/rewritten/"
	sanmaDir     = "../../../../frontend/game_v2/src/fixtures/replays-sanma/"
)

func roundFixture(t *testing.T, name string) []wire.Map {
	t.Helper()
	return replayEvents(t, rewrittenDir+name+".msgpack")
}

func sanmaFixture(t *testing.T, name string) []wire.Map {
	t.Helper()
	return replayEvents(t, sanmaDir+name+".msgpack")
}

func replayEvents(t *testing.T, path string) []wire.Map {
	t.Helper()
	content, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("ReadFile(%s) error = %v", path, err)
	}

	records, err := wire.DecodeReplay(content)
	if err != nil {
		t.Fatalf("DecodeReplay(%s) error = %v", path, err)
	}

	return records[1:]
}

func event(code wire.EventType, fields ...wire.Field) wire.Map {
	return append(wire.Map{{Key: wire.KeyEventType, Value: wire.Int(code)}}, fields...)
}

func ints(values ...int) wire.Array {
	array := make(wire.Array, 0, len(values))
	for _, v := range values {
		array = append(array, wire.Int(v))
	}

	return array
}

func dealtHands() [][]int {
	return [][]int{
		{0, 4, 8, 12, 17, 20, 24, 28, 32, 36, 40, 44, 48},
		{72, 76, 80, 84, 89, 92, 96, 100, 105, 124, 125, 126, 112},
		{1, 5, 9, 13, 21, 25, 29, 33, 37, 41, 45, 49, 53},
		{2, 6, 10, 14, 18, 22, 26, 30, 34, 38, 42, 46, 50},
	}
}

func gameStart(seats int) wire.Map {
	players := make(wire.Array, 0, seats)
	for s := range seats {
		players = append(players, wire.Map{{Key: wire.KeySeat, Value: wire.Int(s)}})
	}

	return event(wire.EventGameStarted,
		wire.Field{Key: wire.KeyGameID, Value: wire.Str("built")},
		wire.Field{Key: wire.KeyPlayers, Value: players})
}

func roundStart(dealer int, scores []int, hands [][]int) wire.Map {
	players := make(wire.Array, 0, len(hands))
	for s := range hands {
		players = append(players, wire.Map{
			{Key: wire.KeySeat, Value: wire.Int(s)},
			{Key: wire.KeyScore, Value: wire.Int(scores[s])},
			{Key: wire.KeyTiles, Value: ints(hands[s]...)},
		})
	}

	return event(wire.EventRoundStarted,
		wire.Field{Key: wire.KeyDealer, Value: wire.Int(dealer)},
		wire.Field{Key: wire.KeyPlayers, Value: players})
}

func seatAndTile(t *testing.T, s, id int) (tile.Seat, tile.TileID) {
	t.Helper()
	seat, seatOK := tile.NewSeat(s)
	tileID, tileOK := tile.NewTileID(id)
	if !seatOK || !tileOK {
		t.Fatalf("seat %d or tile %d is out of range", s, id)
	}

	return seat, tileID
}

func drawAndDiscard(t *testing.T, s, id int, riichi bool) []wire.Map {
	t.Helper()
	seat, tileID := seatAndTile(t, s, id)
	move := wire.Move{Seat: seat, Tile: tileID, Tsumogiri: true, Riichi: riichi}
	return []wire.Map{
		event(wire.EventDraw, wire.Field{Key: wire.KeyPackedMove, Value: wire.Int(wire.PackDraw(seat, tileID))}),
		event(wire.EventDiscard, wire.Field{Key: wire.KeyPackedMove, Value: wire.Int(wire.PackDiscard(move))}),
	}
}

func ronAfterTheLosersDeposit(t *testing.T) []wire.Map {
	t.Helper()
	records := []wire.Map{roundStart(0, []int{250, 250, 250, 250}, dealtHands())}
	records = append(records, drawAndDiscard(t, 0, 104, true)...)
	records = append(records, event(wire.EventRiichiDeclared, wire.Field{Key: wire.KeySeat, Value: wire.Int(0)}))
	records = append(records, drawAndDiscard(t, 1, 128, false)...)
	records = append(records, drawAndDiscard(t, 2, 129, false)...)
	records = append(records, drawAndDiscard(t, 3, 130, false)...)
	records = append(records, drawAndDiscard(t, 0, 114, false)...)
	hand := wire.Map{
		{Key: wire.KeyHan, Value: wire.Int(6)},
		{Key: wire.KeyFu, Value: wire.Int(40)},
		{Key: wire.KeyYaku, Value: wire.Array{
			wire.Map{{Key: wire.KeyYakuID, Value: wire.Int(int(play.YakuHaku))}, {Key: wire.KeyHan, Value: wire.Int(1)}},
			wire.Map{{Key: wire.KeyYakuID, Value: wire.Int(int(play.YakuIttsu))}, {Key: wire.KeyHan, Value: wire.Int(2)}},
			wire.Map{{Key: wire.KeyYakuID, Value: wire.Int(int(play.YakuHonitsu))}, {Key: wire.KeyHan, Value: wire.Int(3)}},
		}},
		{Key: wire.KeyPoints, Value: wire.Int(120)},
		{Key: wire.KeyHandLimit, Value: wire.Str(play.LimitHaneman.String())},
	}
	win := wire.Map{{Key: wire.KeyWinnerSeat, Value: wire.Int(1)}, {Key: wire.KeyHandResult, Value: hand}}
	return append(records, event(wire.EventRoundEnd,
		wire.Field{Key: wire.KeyResultType, Value: wire.Int(wire.ResultRon)},
		wire.Field{Key: wire.KeyLoserSeat, Value: wire.Int(0)},
		wire.Field{Key: wire.KeyWinningTile, Value: wire.Int(114)},
		wire.Field{Key: wire.KeyWinners, Value: wire.Array{win}}))
}

func standing(seat, place, score, finalScore int) wire.Map {
	m := wire.Map{{Key: wire.KeySeat, Value: wire.Int(seat)}}
	if place > 0 {
		m = append(m, wire.Field{Key: wire.KeyPlace, Value: wire.Int(place)})
	}

	return append(m,
		wire.Field{Key: wire.KeyScore, Value: wire.Int(score)},
		wire.Field{Key: wire.KeyFinalScore, Value: wire.Int(finalScore)})
}

func gameEnd(cause string, standings ...wire.Map) wire.Map {
	list := make(wire.Array, 0, len(standings))
	for _, s := range standings {
		list = append(list, s)
	}

	return event(wire.EventGameEnd,
		wire.Field{Key: wire.KeyStandings, Value: list},
		wire.Field{Key: wire.KeyEndCause, Value: wire.Str(cause)})
}

func fold(t *testing.T, records []wire.Map) Game {
	t.Helper()
	game, err := Fold(records)
	if err != nil {
		t.Fatalf("Fold() error = %v", err)
	}

	return game
}

func TestFold_WhenTwoWinnersRonOneDiscard_ShouldCountOneDealInAndEachWin(t *testing.T) {
	records := append(roundFixture(t, "double_ron"), gameEnd("length",
		standing(1, 1, 340, 290), standing(2, 1, 340, 290), standing(3, 3, 330, -70), standing(0, 4, -10, -510)))

	game := fold(t, records)

	want := []playerstats.Stats{
		{
			Places: [4]int{0, 0, 0, 1}, FinalScoreTenths: -510, Negative: 1, Rounds: 1, DealIns: 1,
			DealInPoints: 19700, DealerRounds: 1, ScoreDelta: -26000,
		},
		{
			Places: [4]int{1, 0, 0, 0}, FinalScoreTenths: 290, Rounds: 1, WinsRiichi: 1, Riichi: 1,
			WinPoints: 12000, WinTurns: 2, Yaku: map[int]int{3: 1, 8: 1, 12: 1, 27: 1},
			WinLimits: map[string]int{"haneman": 1}, WinHan: 7, RiichiTurns: 1, RiichiChased: 1, ScoreDelta: 9000,
			RiichiMultiWait: 1,
		},
		{
			Places: [4]int{1, 0, 0, 0}, FinalScoreTenths: 290, Rounds: 1, WinsRiichi: 1, Riichi: 1,
			WinPoints: 7700, WinTurns: 2, Yaku: map[int]int{3: 1, 8: 1, 12: 1},
			WinLimits: map[string]int{"none": 1}, WinHan: 4, RiichiTurns: 1, RiichiChasing: 1, ScoreDelta: 9000,
			RiichiMultiWait: 1,
		},
		{Places: [4]int{0, 0, 1, 0}, FinalScoreTenths: -70, Rounds: 1, ScoreDelta: 8000},
	}
	if game.GameID != "double-ron" {
		t.Errorf("GameID = %q, want %q", game.GameID, "double-ron")
	}
	if diff := cmp.Diff(want, game.Seats); diff != "" {
		t.Errorf("Seats mismatch (-want +got):\n%s", diff)
	}
}

func TestFold_WhenWinsFollowRiichiCallsAndAClosedKan_ShouldClassifyRiichiOpenAndDama(t *testing.T) {
	records := roundFixture(t, "ron_riichi_discard")
	records = append(records, roundFixture(t, "calls_red_fives")[1:]...)
	records = append(records, roundFixture(t, "kans")[1:]...)
	records = append(records, roundFixture(t, "chankan_added")[1:]...)
	records = append(records, ronAfterTheLosersDeposit(t)...)
	records = append(records, gameEnd("length",
		standing(3, 1, 466, 666), standing(1, 2, 290, 90), standing(0, 3, 150, -250), standing(2, 4, 94, -506)))

	game := fold(t, records)

	want := []playerstats.Stats{
		{
			Places: [4]int{0, 0, 1, 0}, FinalScoreTenths: -250, Rounds: 5, DealIns: 2, Riichi: 1, MaxDealerRepeats: 4,
			DealInPoints: 14000, RiichiDealIns: 1, ScoreDelta: -10000, DealerRounds: 5, RiichiTurns: 1,
			RiichiMultiWait: 1,
		},
		{
			Places: [4]int{0, 1, 0, 0}, FinalScoreTenths: 90, Rounds: 5, WinsRiichi: 1, WinsDama: 1, DealIns: 1,
			Riichi: 1, Called: 3, WinPoints: 24000, WinTurns: 4,
			Yaku: map[int]int{3: 1, 8: 1, 12: 1, 15: 1, 27: 2, 36: 1}, DealInPoints: 12000, CalledDealIns: 1,
			ScoreDelta: 4000, WinLimits: map[string]int{"haneman": 2}, WinHan: 13, RiichiTurns: 1, RiichiMultiWait: 1,
		},
		{
			Places: [4]int{0, 0, 0, 1}, FinalScoreTenths: -506, Rounds: 5, WinsDama: 1, DealIns: 1, Called: 1,
			WinPoints: 12000, WinTurns: 2, Yaku: map[int]int{4: 1, 12: 1, 27: 1}, DealInPoints: 12000,
			ScoreDelta: -15600, WinLimits: map[string]int{"haneman": 1}, WinHan: 6,
		},
		{
			Places: [4]int{1, 0, 0, 0}, FinalScoreTenths: 666, Rounds: 5, WinsOpen: 1, WinsDama: 1, Tsumo: 1,
			Called: 1, WinPoints: 26000, WinTurns: 5, Yaku: map[int]int{0: 1, 5: 1, 13: 1}, ScoreDelta: 21600,
			WinLimits: map[string]int{"none": 1, "sanbaiman": 1}, WinHan: 13,
		},
	}
	if diff := cmp.Diff(want, game.Seats); diff != "" {
		t.Errorf("Seats mismatch (-want +got):\n%s", diff)
	}
}

func TestFold_WhenTheDealerRepeats_ShouldKeepEachSeatsLongestRun(t *testing.T) {
	records := []wire.Map{gameStart(4)}
	scores := [][]int{{250, 250, 250, 250}, {310, 230, 230, 230}, {370, 210, 210, 210}, {430, 190, 190, 190}}
	for i, dealer := range []int{0, 0, 0, 1, 1} {
		records = append(records, roundStart(dealer, scores[min(i, len(scores)-1)], dealtHands()))
	}

	records = append(records, gameEnd("tobi",
		standing(2, 0, 450, 650), standing(0, 0, 340, 140), standing(3, 0, 230, -170), standing(1, 0, -20, -620)))

	game := fold(t, records)

	want := []playerstats.Stats{
		{
			Places: [4]int{0, 1, 0, 0}, FinalScoreTenths: 140, Rounds: 5, MaxDealerRepeats: 2, DealerRounds: 3,
			ScoreDelta: 9000,
		},
		{
			Places: [4]int{0, 0, 0, 1}, FinalScoreTenths: -620, Negative: 1, Tobi: 1, Rounds: 5, MaxDealerRepeats: 1,
			DealerRounds: 2, ScoreDelta: -27000,
		},
		{Places: [4]int{1, 0, 0, 0}, FinalScoreTenths: 650, Rounds: 5, ScoreDelta: 20000},
		{Places: [4]int{0, 0, 1, 0}, FinalScoreTenths: -170, Rounds: 5, ScoreDelta: -2000},
	}
	if diff := cmp.Diff(want, game.Seats); diff != "" {
		t.Errorf("Seats mismatch (-want +got):\n%s", diff)
	}
}

func TestFold_WhenFourSeatsDepositInOneRound_ShouldCountEachLaterDepositChasingAndEachEarlierOneChasedOnce(t *testing.T) {
	records := append(roundFixture(t, "four_riichi"), gameEnd("length",
		standing(0, 1, 280, 580), standing(1, 2, 240, 40), standing(2, 3, 240, -160), standing(3, 4, 240, -460)))

	game := fold(t, records)

	want := []playerstats.Stats{
		{
			Places: [4]int{1, 0, 0, 0}, FinalScoreTenths: 580, Rounds: 1, Riichi: 1, DealerRounds: 1, RiichiTurns: 1,
			RiichiChased: 1, ScoreDelta: 3000, RiichiMultiWait: 1,
		},
		{
			Places: [4]int{0, 1, 0, 0}, FinalScoreTenths: 40, Rounds: 1, Riichi: 1, RiichiTurns: 1, RiichiChasing: 1,
			RiichiChased: 1, ScoreDelta: -1000, RiichiMultiWait: 1,
		},
		{
			Places: [4]int{0, 0, 1, 0}, FinalScoreTenths: -160, Rounds: 1, Riichi: 1, RiichiTurns: 1, RiichiChasing: 1,
			RiichiChased: 1, ScoreDelta: -1000, RiichiMultiWait: 1,
		},
		{
			Places: [4]int{0, 0, 0, 1}, FinalScoreTenths: -460, Rounds: 1, Riichi: 1, RiichiTurns: 1, RiichiChasing: 1,
			ScoreDelta: -1000, RiichiMultiWait: 1,
		},
	}
	if diff := cmp.Diff(want, game.Seats); diff != "" {
		t.Errorf("Seats mismatch (-want +got):\n%s", diff)
	}
}

func TestFold_WhenRoundsEndInLimitsAndANagashi_ShouldCountEachLimitOnceAndTheNagashiAsADraw(t *testing.T) {
	records := roundFixture(t, "riichi")
	records = append(records, roundFixture(t, "nagashi")[1:]...)
	records = append(records, roundFixture(t, "kazoe")[1:]...)
	records = append(records, roundFixture(t, "double_yakuman")[1:]...)

	game := fold(t, records)

	want := []playerstats.Stats{
		{
			Places: [4]int{1, 0, 0, 0}, FinalScoreTenths: 1310, Rounds: 4, WinsRiichi: 1, WinsDama: 1, Tsumo: 2,
			Riichi: 1, WinPoints: 144000, WinTurns: 4, MaxDealerRepeats: 3,
			Yaku: map[int]int{0: 1, 3: 1, 8: 1, 12: 1, 13: 1, 38: 1, 39: 1, 112: 1}, ExhaustiveDraws: 1, ScoreDelta: 96000,
			WinLimits: map[string]int{"kazoe_yakuman": 1, "yakuman": 1}, DealerRounds: 4, DealerWins: 2, RiichiTurns: 1,
			RiichiMultiWait: 1,
			Yakuman: []playerstats.YakumanWin{
				{GameID: game.GameID, Seat: 0, Round: 2},
				{GameID: game.GameID, Seat: 0, Round: 3, Yaku: []int{112}},
			},
		},
		{
			Places: [4]int{0, 1, 0, 0}, FinalScoreTenths: -270, Negative: 1, Tobi: 1, Rounds: 4, WinsRiichi: 1,
			Tsumo: 1, Riichi: 1, WinPoints: 8000, WinTurns: 4, Yaku: map[int]int{0: 1, 1: 1, 12: 1}, ExhaustiveDraws: 1,
			ScoreDelta: -32000, WinLimits: map[string]int{"mangan": 1}, WinHan: 5, RiichiTurns: 2, RiichiChased: 1,
			WinsUradora: 1, RiichiMultiWait: 1,
		},
		{
			Places: [4]int{0, 0, 1, 0}, FinalScoreTenths: -470, Negative: 1, Tobi: 1, Rounds: 4, Called: 1,
			ExhaustiveDraws: 1, ScoreDelta: -32000,
		},
		{
			Places: [4]int{0, 0, 0, 1}, FinalScoreTenths: -570, Negative: 1, Tobi: 1, Rounds: 4, Riichi: 1,
			ExhaustiveDraws: 1, TenpaiAtDraw: 1, ScoreDelta: -32000, RiichiTurns: 2, RiichiChasing: 1,
		},
	}
	if diff := cmp.Diff(want, game.Seats); diff != "" {
		t.Errorf("Seats mismatch (-want +got):\n%s", diff)
	}
}

func TestFold_WhenDepositsWaitOnAnOwnDiscardOrBesideAClosedKan_ShouldCountFuritenAndOnlyTheRealWaits(t *testing.T) {
	hands := [][]int{
		{0, 1, 2, 3, 4, 8, 36, 40, 44, 84, 89, 92, 132},
		{12, 17, 49, 53, 57, 61, 65, 69, 77, 81, 85, 108, 109},
		{24, 28, 32, 25, 29, 33, 26, 30, 34, 64, 68, 72, 96},
		{97, 98, 100, 101, 102, 112, 113, 116, 117, 120, 121, 128, 129},
	}
	seat, drawn := seatAndTile(t, 0, 133)
	kan, err := wire.PackMeld(wire.Meld{Caller: seat, Kind: play.MeldClosedKan, Tiles: tileIDs(t, 0, 1, 2, 3)})
	if err != nil {
		t.Fatalf("PackMeld() error = %v", err)
	}

	discarder, called := seatAndTile(t, 1, 20)
	caller, held := seatAndTile(t, 2, 96)
	chi, err := wire.PackMeld(wire.Meld{
		Caller: caller, Kind: play.MeldChi, Tiles: tileIDs(t, 20, 24, 28),
		Called: play.Some(called), From: play.Some(discarder),
	})
	if err != nil {
		t.Fatalf("PackMeld() error = %v", err)
	}

	chiDiscard := wire.PackDiscard(wire.Move{Seat: caller, Tile: held})

	records := []wire.Map{
		gameStart(4),
		roundStart(0, []int{250, 250, 250, 250}, hands),
		event(wire.EventDraw, wire.Field{Key: wire.KeyPackedMove, Value: wire.Int(wire.PackDraw(seat, drawn))}),
		event(wire.EventMeld, wire.Field{Key: wire.KeyPackedMeld, Value: wire.Int(kan)}),
	}
	records = append(records, drawAndDiscard(t, 0, 13, true)...)
	records = append(records, event(wire.EventRiichiDeclared, wire.Field{Key: wire.KeySeat, Value: wire.Int(0)}))
	records = append(records, drawAndDiscard(t, 1, 20, false)...)
	records = append(records,
		event(wire.EventMeld, wire.Field{Key: wire.KeyPackedMeld, Value: wire.Int(chi)}),
		event(wire.EventDiscard, wire.Field{Key: wire.KeyPackedMove, Value: wire.Int(chiDiscard)}))
	records = append(records, drawAndDiscard(t, 3, 135, false)...)
	records = append(records, drawAndDiscard(t, 0, 105, false)...)
	records = append(records, drawAndDiscard(t, 1, 124, true)...)
	records = append(records, event(wire.EventRiichiDeclared, wire.Field{Key: wire.KeySeat, Value: wire.Int(1)}))
	records = append(records, gameEnd("length",
		standing(0, 1, 250, 450), standing(1, 2, 240, 40), standing(2, 3, 255, -145), standing(3, 4, 255, -345)))

	game := fold(t, records)

	got := make([][2]int, len(game.Seats))
	for s, stats := range game.Seats {
		got[s] = [2]int{stats.RiichiMultiWait, stats.RiichiFuriten}
	}
	want := [][2]int{{0, 1}, {1, 1}, {0, 0}, {0, 0}}
	if diff := cmp.Diff(want, got); diff != "" {
		t.Errorf("(multi-wait, furiten) per seat mismatch (-want +got):\n%s", diff)
	}
}

func TestFold_WhenThreePlayersPlay_ShouldCountPlacesRoundsAndDrawsOfThreeSeats(t *testing.T) {
	records := sanmaFixture(t, "nuki_tsumo")
	records = append(records, sanmaFixture(t, "exhaustive_draw")[1:]...)
	records = append(records, gameEnd("length",
		standing(1, 0, 400, 500), standing(0, 0, 350, 0), standing(2, 0, 300, -500)))

	game := fold(t, records)

	want := []playerstats.Stats{
		{
			Places: [4]int{0, 1, 0, 0}, Rounds: 3, WinsRiichi: 1, Tsumo: 1, Riichi: 1, WinPoints: 12000, WinTurns: 2,
			MaxDealerRepeats: 1, Yaku: map[int]int{0: 1, 1: 1, 5: 1}, ExhaustiveDraws: 1,
			WinLimits: map[string]int{"haneman": 1}, WinHan: 6, DealerRounds: 2, DealerWins: 1, RiichiTurns: 1,
			WinsUradora: 1,
		},
		{
			Places: [4]int{1, 0, 0, 0}, FinalScoreTenths: 500, Rounds: 3, Riichi: 1, ExhaustiveDraws: 1,
			TenpaiAtDraw: 1, ScoreDelta: 5000, DealerRounds: 1, RiichiTurns: 1,
		},
		{Places: [4]int{0, 0, 1, 0}, FinalScoreTenths: -500, Rounds: 3, ExhaustiveDraws: 1, ScoreDelta: -5000},
	}
	if diff := cmp.Diff(want, game.Seats); diff != "" {
		t.Errorf("Seats mismatch (-want +got):\n%s", diff)
	}
}

func TestFold_WhenARiichiFollowsANorthSetAside_ShouldCountTheWaitsOfTheHandWithoutIt(t *testing.T) {
	const (
		north       = 120
		replacement = 108
	)
	hands := [][]int{
		{40, 44, 48, 56, 60, 64, 76, 80, 84, 92, 96, 124, north},
		{0, 32, 36, 45, 53, 61, 69, 77, 85, 93, 101, 112, 116},
		{1, 33, 37, 46, 54, 62, 70, 78, 86, 94, 102, 113, 117},
	}
	records := []wire.Map{
		gameStart(len(hands)),
		roundStart(0, []int{350, 350, 350}, hands),
		drawAndDiscard(t, 0, 125, false)[0],
		event(wire.EventNuki,
			wire.Field{Key: wire.KeySeat, Value: wire.Int(0)},
			wire.Field{Key: wire.KeyTileID, Value: wire.Int(north)}),
	}
	records = append(records, drawAndDiscard(t, 0, replacement, true)...)
	records = append(records, event(wire.EventRiichiDeclared, wire.Field{Key: wire.KeySeat, Value: wire.Int(0)}))
	records = append(records, gameEnd("length",
		standing(1, 0, 350, 0), standing(2, 0, 350, 0), standing(0, 0, 340, -100)))

	if got := fold(t, records).Seats[0].RiichiMultiWait; got != 1 {
		t.Errorf("RiichiMultiWait = %d, want 1 for a wait on 5s and 8s", got)
	}
}

func tileIDs(t *testing.T, ids ...int) []tile.TileID {
	t.Helper()
	tiles := make([]tile.TileID, 0, len(ids))
	for _, id := range ids {
		_, tileID := seatAndTile(t, 0, id)
		tiles = append(tiles, tileID)
	}

	return tiles
}
