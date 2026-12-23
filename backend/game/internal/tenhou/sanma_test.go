package tenhou

import (
	"errors"
	"os"
	"slices"
	"testing"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
	"github.com/MahjongRepository/ronin/backend/game/internal/wire"
)

const sanmaFixtures = "../../../../frontend/game_v2/src/fixtures/replays-sanma/"

func finishedSanmaReplay(t *testing.T, fixture string, firstDealer int) []byte {
	t.Helper()
	content, err := os.ReadFile(sanmaFixtures + fixture)
	if err != nil {
		t.Fatalf("read %s: %v", fixture, err)
	}

	records, err := wire.DecodeReplay(content)
	if err != nil {
		t.Fatalf("DecodeReplay error = %v", err)
	}

	for i, f := range records[1] {
		if f.Key == wire.KeyDealer {
			records[1][i].Value = wire.Int(firstDealer)
		}
	}

	var standings wire.Array
	for s := range tile.ThreePlayer.SeatCount() {
		standings = append(standings, wire.Map{
			{Key: wire.KeySeat, Value: wire.Int(s)},
			{Key: wire.KeyScore, Value: wire.Int(350)},
			{Key: wire.KeyFinalScore, Value: wire.Int(0)},
		})
	}

	records = append(records, wire.Map{
		{Key: wire.KeyEventType, Value: wire.Int(wire.EventGameEnd)},
		{Key: wire.KeyWinnerSeat, Value: wire.Int(0)},
		{Key: wire.KeyStandings, Value: standings},
		{Key: wire.KeyLeftoverBonus, Value: wire.Int(0)},
		{Key: wire.KeyLeftoverRiichi, Value: wire.Int(0)},
		{Key: wire.KeyRoundCount, Value: wire.Int(1)},
		{Key: wire.KeyEndCause, Value: wire.Str("length")},
	})
	finished, err := wire.EncodeReplay(records)
	if err != nil {
		t.Fatalf("EncodeReplay error = %v", err)
	}

	return finished
}

func TestConvertJSON_WhenThreePlayersPlay_ShouldLeaveTheFourthSeatEmptyAndListNorthsAmongTheDiscards(t *testing.T) {
	const winner, feeder, empty = 0, 2, 3
	content := finishedSanmaReplay(t, "open_kan_nuki.msgpack", 1)
	log := convertedJSON(t, content)
	assertJSON(t, "rule", log.Rule, `{"disp":"三般南喰赤","aka53":1,"aka52":1,"aka51":0}`)
	assertJSON(t, "name", log.Name, `["Bob","Charlie","Alice",""]`)
	assertJSON(t, "sc", log.Scores, `[35000,0,35000,0,35000,0,0,0]`)

	kyoku := log.Log[0]
	assertJSON(t, "kyoku header", kyoku[0], `[2,0,0]`)
	assertJSON(t, "start scores", kyoku[1], `[35000,35000,35000,0]`)
	assertJSON(t, "kan caller's draw row", drawRow(kyoku, winner), `["45m454545",33,34]`)
	assertJSON(t, "kan caller's discard row", discardRow(kyoku, winner), `[0,"f44"]`)
	assertJSON(t, "feeder's discard row", discardRow(kyoku, feeder), `[60]`)
	assertJSON(t, "empty seat's rows", kyoku[firstSeatSlot+empty*slotsPerSeat:resultSlot], `[[],[],[]]`)
	assertJSON(t, "result row", kyoku[resultSlot], `["和了",[3900,-1300,-2600,0],`+
		`[0,0,0,"40符3飜1300-2600点","嶺上開花(1飜)","役牌 白(1飜)","抜きドラ(1飜)"]]`)

	if _, err := Convert(content); !errors.Is(err, ErrThreePlayer) {
		t.Errorf("Convert error = %v, want ErrThreePlayer", err)
	}
}

func TestConvertJSON_WhenANukiRecordFitsNoSanmaSeatOrTile_ShouldFailInsteadOfWritingAWrongLog(t *testing.T) {
	const north, white = 120, 124
	nuki := func(seat, tileID int) wire.Map {
		return wire.Map{
			{Key: wire.KeyEventType, Value: wire.Int(wire.EventNuki)},
			{Key: wire.KeySeat, Value: wire.Int(seat)},
			{Key: wire.KeyTileID, Value: wire.Int(tileID)},
		}
	}
	sanma := finishedSanmaReplay(t, "open_kan_nuki.msgpack", 1)
	tests := []struct {
		name    string
		content []byte
		nuki    wire.Map
	}{
		{name: "the seat nobody sits in", content: sanma, nuki: nuki(3, north)},
		{name: "a tile that is no North", content: sanma, nuki: nuki(0, white)},
		{name: "a four-player game", content: daisangenRonReplay(t), nuki: nuki(0, north)},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			records, err := wire.DecodeReplay(tc.content)
			if err != nil {
				t.Fatalf("DecodeReplay error = %v", err)
			}

			const afterRoundStart = 3
			content, err := wire.EncodeReplay(slices.Insert(records, afterRoundStart, tc.nuki))
			if err != nil {
				t.Fatalf("EncodeReplay error = %v", err)
			}

			log, err := ConvertJSON(content)
			if recordErr, ok := errors.AsType[RecordError](err); !ok || recordErr.Record != afterRoundStart+1 {
				t.Errorf("ConvertJSON = %s, %v; want a RecordError at record %d", log, err, afterRoundStart+1)
			}
		})
	}
}
