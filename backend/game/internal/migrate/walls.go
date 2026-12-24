package migrate

import (
	"slices"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
	"github.com/MahjongRepository/ronin/backend/game/internal/wire"
)

func (r *rewriter) addWalls() {
	var game wire.Map
	for i, record := range r.out {
		event, _ := intOf(record, wire.KeyEventType)
		if wire.EventType(event) == wire.EventGameStarted {
			game = record
		}

		if wire.EventType(event) != wire.EventRoundStarted {
			continue
		}

		wall, salt, matches := seedWall(game, record)
		if !matches {
			r.roundsWithoutWall++
			continue
		}

		aka := tile.AkaDoraDisabled
		if hasAkadora, _ := game.Get(wire.KeyHasAkadora); hasAkadora == wire.Bool(true) {
			aka = tile.AkaDoraEnabled
		}

		r.out[i] = append(slices.Clone(record),
			wire.Field{Key: wire.KeyWall, Value: tileValues(wall)},
			wire.Field{Key: wire.KeyWallSalt, Value: wire.Str(salt)},
			wire.Field{Key: wire.KeyWallHash, Value: wire.Str(engine.WallHash(wall, aka, salt))})
		r.applied[TransformWalls] = true
	}
}

func seedWall(game, round wire.Map) ([]tile.TileID, string, bool) {
	table := tile.FourPlayer
	if mode, _ := intOf(game, wire.KeyGameMode); mode == int(wire.GameModeSanma) {
		table = tile.ThreePlayer
	}

	recordedSeed, _ := game.Get(wire.KeySeed)
	seed, _ := recordedSeed.(wire.Bin)
	number, hasNumber := intOf(round, wire.KeyRoundNumber)
	recordedDealer, hasDealer := intOf(round, wire.KeyDealer)
	dealer, isSeat := tile.NewSeat(recordedDealer)
	if len(seed) != engine.SeedBytes || !hasNumber || number < 0 || !hasDealer || !isSeat ||
		dealer.Index() >= table.SeatCount() {
		return nil, "", false
	}

	deal := engine.DealRound(engine.Seed(seed), uint32(number), dealer, table)
	salt := engine.WallSalt(engine.Seed(seed), uint32(number))
	return slices.Concat(deal.Live, deal.DeadWall), salt, isRecordedDeal(deal, round, table)
}

func isRecordedDeal(deal play.RoundDeal, round wire.Map, table tile.Table) bool {
	indicators, _ := round.Get(wire.KeyDoraIndicators)
	if revealed := asArray(indicators); len(revealed) == 0 || revealed[0] != wire.Int(deal.DoraIndicator.Index()) {
		return false
	}

	var recorded [tile.MaxSeats][]int
	players, _ := round.Get(wire.KeyPlayers)
	for _, item := range asArray(players) {
		player := asMap(item)
		n, _ := intOf(player, wire.KeySeat)
		seat, ok := tile.NewSeat(n)
		if !ok {
			return false
		}

		hand, _ := player.Get(wire.KeyTiles)
		recorded[seat.Index()] = sortedInts(asArray(hand))
	}

	for seat := range table.Seats() {
		if !slices.Equal(recorded[seat.Index()], sortedInts(tileValues(deal.Hands[seat.Index()]))) {
			return false
		}
	}

	return true
}

func tileValues(ids []tile.TileID) wire.Array {
	values := make(wire.Array, 0, len(ids))
	for _, id := range ids {
		values = append(values, wire.Int(id.Index()))
	}

	return values
}

func sortedInts(values wire.Array) []int {
	ints := make([]int, 0, len(values))
	for _, v := range values {
		n, _ := v.(wire.Int)
		ints = append(ints, int(n))
	}

	slices.Sort(ints)
	return ints
}
