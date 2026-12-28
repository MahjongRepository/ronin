package main

import (
	"fmt"
	"slices"
	"strings"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
	"github.com/MahjongRepository/ronin/backend/game/internal/messaging"
	"github.com/MahjongRepository/ronin/backend/game/internal/session"
	"github.com/MahjongRepository/ronin/backend/game/internal/wire"
)

const (
	fullGameID           = "fixture-fg"
	fullGameSeedHex      = "1"
	eagerGameSeedHex     = "09"
	eagerDoubleRonSeed   = "033c"
	seedHexLength        = 2 * len(engine.Seed{})
	doubleRonOccurrence  = 3
	doubleRonRoundNumber = 3
)

func fullGameFixture() (recording, error) {
	seedHex := strings.Repeat(fullGameSeedHex, seedHexLength)
	seed, err := engine.ParseSeed(seedHex)
	if err != nil {
		return recording{}, fmt.Errorf("full_game: parse seed %s: %w", seedHex, err)
	}

	roster := messaging.Roster{GameID: fullGameID, Names: [tile.MaxSeats]string{"Wanjirou", "Ojisan", "Ichihime", "Akagi"}}
	want := endsInGame(result(wire.ResultExhaustiveDraw))
	return playPolicyGame("full_game", seed, roster, defaultPolicy, want)
}

func eagerSeeded(id, seedPair string, want outcome) (recording, error) {
	seedHex := strings.Repeat(seedPair, seedHexLength/len(seedPair))
	seed, err := engine.ParseSeed(seedHex)
	if err != nil {
		return recording{}, fmt.Errorf("%s: parse seed %s: %w", id, seedHex, err)
	}

	roster, _, _ := session.SeatPlayers(id, atTheTable().players, nil, seed, session.SeatingShuffled, play.RulesetRonin4P)
	return playPolicyGame(id, seed, roster, eagerPolicy, want)
}

func eagerGame() (recording, error) {
	played, err := eagerSeeded("eager-game", eagerGameSeedHex,
		endsInGame(result(wire.ResultTsumo, field(wire.KeyWinnerSeat, n(3)))))
	if err != nil {
		return recording{}, err
	}

	return played, requireWinsOffSeatZero("eager-game", played)
}

func requireWinsOffSeatZero(name string, r recording) error {
	dealer := -1
	var results []int
	for _, record := range r.records {
		switch {
		case isEvent(record, wire.EventRoundStarted):
			dealer, _ = record.Int(wire.KeyDealer)
		case isEvent(record, wire.EventRoundEnd) && dealer != 0:
			code, _ := record.Int(wire.KeyResultType)
			results = append(results, code)
		}
	}

	if !slices.Contains(results, int(wire.ResultTsumo)) || !slices.Contains(results, int(wire.ResultRon)) {
		return fmt.Errorf("%s: no tsumo and ron both in rounds dealt by a seat other than 0", name)
	}

	return nil
}

func doubleRonOnHonba() (recording, error) {
	const name = "double-ron-on-honba"
	played, err := eagerSeeded(name, eagerDoubleRonSeed, endsInGame(result(wire.ResultExhaustiveDraw)))
	if err != nil {
		return recording{}, err
	}

	dealt, err := cutAfter(name, played, wire.EventRoundStarted, doubleRonOccurrence)
	if err != nil {
		return recording{}, err
	}

	doubleRon := ronResult(0,
		win(1, field(wire.KeyScoreChanges, wire.StrMap{{Key: "0", Value: n(-22)}, {Key: "1", Value: n(22)}})),
		win(3, field(wire.KeyScoreChanges, wire.StrMap{{Key: "0", Value: n(-16)}, {Key: "3", Value: n(16)}})))
	err = requireOutcome(name, dealt, thenRecord(doubleRon, wire.EventRoundStarted, wire.Map{
		field(wire.KeyRoundNumber, n(doubleRonRoundNumber)), field(wire.KeyHonba, n(0)),
	}))
	if err != nil {
		return recording{}, err
	}

	cut, err := cutAfter(name, played, wire.EventRoundEnd, doubleRonOccurrence)
	if err != nil {
		return recording{}, err
	}

	return cut, requireOutcome(name, cut, endsAt(result(wire.ResultTsumo, field(wire.KeyWinnerSeat, n(2)))))
}

func truncatedMidRound() (recording, error) {
	played, err := kansFixture()
	if err != nil {
		return recording{}, err
	}

	return cutAfter("truncated-mid-round", played, wire.EventDoraRevealed, -1)
}

func truncatedAfterRound() (recording, error) {
	played, err := fullGameFixture()
	if err != nil {
		return recording{}, err
	}

	return cutAfter("truncated-after-round", played, wire.EventRoundEnd, 1)
}
