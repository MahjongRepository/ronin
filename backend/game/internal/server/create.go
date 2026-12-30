package server

import (
	"encoding/json"
	"regexp"
	"slices"
	"strconv"
	"time"
	"unicode/utf8"

	"github.com/MahjongRepository/ronin/backend/game/internal/bots"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
	"github.com/MahjongRepository/ronin/backend/game/internal/session"
	"github.com/MahjongRepository/ronin/backend/game/internal/wire"
	"github.com/MahjongRepository/ronin/backend/internal/character"
	"github.com/MahjongRepository/ronin/backend/internal/replayfile"
)

const (
	modeSanma       = "sanma"
	lengthHanchan   = "hanchan"
	lengthTonpusen  = "tonpusen"
	maxNameLength   = 50
	maxUserIDLength = 100
	maxTicketLength = 2000

	minTurnSeconds         = 1
	maxTurnSeconds         = 600
	maxBankSeconds         = 600
	maxObserveDelaySeconds = 3600
)

var strictInteger = regexp.MustCompile(`^-?[0-9]+$`)

type createGameRequest struct {
	gameID   string
	ruleset  play.Ruleset
	players  []session.PlayerSpec
	bots     []bots.Level
	seating  session.Seating
	settings session.GameSettings
}

func (r createGameRequest) botNames() []string {
	players := make([]string, len(r.players))
	for i, p := range r.players {
		players[i] = p.Name
	}

	return session.NameBots(players, r.bots)
}

func parseCreateGame(body []byte) (createGameRequest, bool) {
	fields, ok := objectOf(body, "game_id", "players", "bots", "bot_winds", "fixed_seats", "mode", "length",
		"turbo", "turn_seconds", "bank_seconds", "observe_delay_seconds", "hints", "rules", "test_play", "ranked")
	if !ok {
		return createGameRequest{}, false
	}

	gameID, ok := stringOf(fields["game_id"], 0, 0)
	if !ok || !replayfile.IsValidGameID(gameID) {
		return createGameRequest{}, false
	}

	ruleset, ok := rulesetOf(fields)
	if !ok {
		return createGameRequest{}, false
	}

	botLevels, ok := botsOf(fields)
	if !ok {
		return createGameRequest{}, false
	}

	players, ok := playersOf(fields["players"])
	if !ok || !unique(players) {
		return createGameRequest{}, false
	}

	fixed, fixedOK := boolOf(fields["fixed_seats"])
	if !fixedOK {
		return createGameRequest{}, false
	}

	botWinds, ok := botWindsOf(fields, len(botLevels), ruleset.Table().SeatCount())
	if !ok || (len(botWinds) > 0 && !fixed) {
		return createGameRequest{}, false
	}

	settings, ok := settingsOf(fields)
	if !ok {
		return createGameRequest{}, false
	}

	return createGameRequest{
		gameID: gameID, ruleset: ruleset, players: players, bots: botLevels, settings: settings,
		seating: session.Seating{IsFixed: fixed, BotWinds: botWinds},
	}, true
}

func settingsOf(fields map[string]json.RawMessage) (session.GameSettings, bool) {
	turbo, turboOK := boolOf(fields["turbo"])
	turn, turnOK := secondsOf(fields, "turn_seconds", minTurnSeconds, maxTurnSeconds)
	bank, bankOK := secondsOf(fields, "bank_seconds", 0, maxBankSeconds)
	delay, delayOK := secondsOf(fields, "observe_delay_seconds", 0, maxObserveDelaySeconds)
	hints, hintsOK := hintsOf(fields)
	testPlay, testPlayOK := boolOf(fields["test_play"])
	ranked, rankedOK := boolOf(fields["ranked"])
	if !turboOK || (turbo && (turn.OK || bank.OK)) {
		return session.GameSettings{}, false
	}

	if !turnOK || !bankOK || !delayOK || !hintsOK || !testPlayOK || !rankedOK || (ranked && testPlay) {
		return session.GameSettings{}, false
	}

	return session.GameSettings{
		Turbo: turbo, BaseTurn: turn, Bank: bank, ObserveDelay: delay, Hints: hints, TestPlay: testPlay, Ranked: ranked,
	}, true
}

func secondsOf(fields map[string]json.RawMessage, key string, lowest, highest int) (play.Option[time.Duration], bool) {
	raw, present := fields[key]
	if !present {
		return play.Option[time.Duration]{}, true
	}

	if !strictInteger.Match(raw) {
		return play.Option[time.Duration]{}, false
	}

	n, err := strconv.Atoi(string(raw))
	if err != nil || n < lowest || n > highest {
		return play.Option[time.Duration]{}, false
	}

	return play.Some(time.Duration(n) * time.Second), true
}

func hintsOf(fields map[string]json.RawMessage) (play.Option[bool], bool) {
	raw, present := fields["hints"]
	if !present {
		return play.Option[bool]{}, true
	}

	hints, ok := boolOf(raw)
	return play.Option[bool]{Value: hints, OK: ok}, ok
}

func rulesetOf(fields map[string]json.RawMessage) (play.Ruleset, bool) {
	length, ok := lengthOf(fields)
	if !ok {
		return 0, false
	}

	base := rulesetOfLength(length, play.RulesetRonin4P, play.RulesetRonin4PTonpusen)
	if raw, present := fields["mode"]; present {
		mode, isString := stringOf(raw, 0, 0)
		if !isString || mode != modeSanma {
			return 0, false
		}

		base = rulesetOfLength(length, play.RulesetRonin3P, play.RulesetRonin3PTonpusen)
	}

	rules, present := fields["rules"]
	if !present {
		return base, true
	}

	variations, ok := variationsOf(rules)
	return base.With(variations), ok && base.TakesVariations()
}

func variationsOf(raw json.RawMessage) (play.Variations, bool) {
	var rules map[string]json.RawMessage
	if err := json.Unmarshal(raw, &rules); err != nil || rules == nil {
		return 0, false
	}

	var variations play.Variations
	for key, setting := range rules {
		value, ok := ruleValueOf(setting)
		variation, known := wire.VariationOf(key, value)
		if !ok || !known {
			return 0, false
		}

		variations |= variation
	}

	return variations, true
}

func ruleValueOf(raw json.RawMessage) (wire.Value, bool) {
	if text, ok := stringOf(raw, 0, 0); ok {
		return wire.Str(text), true
	}

	if strictInteger.Match(raw) {
		n, err := strconv.Atoi(string(raw))
		return wire.Int(n), err == nil
	}

	on, ok := boolOf(raw)
	return wire.Bool(on), ok
}

func rulesetOfLength(length play.Length, hanchan, tonpusen play.Ruleset) play.Ruleset {
	if length == play.Tonpusen {
		return tonpusen
	}

	return hanchan
}

func lengthOf(fields map[string]json.RawMessage) (play.Length, bool) {
	raw, present := fields["length"]
	if !present {
		return play.Hanchan, true
	}

	length, ok := stringOf(raw, 0, 0)
	switch {
	case ok && length == lengthHanchan:
		return play.Hanchan, true
	case ok && length == lengthTonpusen:
		return play.Tonpusen, true
	}

	return play.Hanchan, false
}

func boolOf(raw json.RawMessage) (value, ok bool) {
	switch string(raw) {
	case "", "false":
		return false, true
	case "true":
		return true, true
	}

	return false, false
}

func objectOf(data []byte, keys ...string) (map[string]json.RawMessage, bool) {
	if !utf8.Valid(data) {
		return nil, false
	}

	var fields map[string]json.RawMessage
	err := json.Unmarshal(data, &fields)
	if err != nil || fields == nil {
		return nil, false
	}

	allowed := make(map[string]bool, len(keys))
	for _, k := range keys {
		allowed[k] = true
	}

	for k := range fields {
		if !allowed[k] {
			return nil, false
		}
	}

	return fields, true
}

func stringOf(raw json.RawMessage, minLength, maxLength int) (string, bool) {
	if len(raw) == 0 || raw[0] != '"' {
		return "", false
	}

	var s string
	err := json.Unmarshal(raw, &s)
	if err != nil {
		return "", false
	}

	length := utf8.RuneCountInString(s)
	if length < minLength || (maxLength > 0 && length > maxLength) {
		return "", false
	}

	return s, true
}

func botsOf(fields map[string]json.RawMessage) ([]bots.Level, bool) {
	raw, present := fields["bots"]
	if !present {
		return nil, true
	}

	if raw[0] != '[' {
		return nil, false
	}

	var items []json.RawMessage
	err := json.Unmarshal(raw, &items)
	if err != nil {
		return nil, false
	}

	levels := make([]bots.Level, 0, len(items))
	for _, item := range items {
		level, ok := stringOf(item, 1, 0)
		if !ok {
			return nil, false
		}

		levels = append(levels, bots.Level(level))
	}

	return levels, true
}

func botWindsOf(fields map[string]json.RawMessage, botCount, seatCount int) ([]int, bool) {
	raw, present := fields["bot_winds"]
	if !present {
		return nil, true
	}

	var items []json.RawMessage
	err := json.Unmarshal(raw, &items)
	if err != nil || len(items) != botCount {
		return nil, false
	}

	winds := make([]int, 0, len(items))
	for _, item := range items {
		if !strictInteger.Match(item) {
			return nil, false
		}

		wind, atoiErr := strconv.Atoi(string(item))
		if atoiErr != nil || wind < 0 || wind >= seatCount || slices.Contains(winds, wind) {
			return nil, false
		}

		winds = append(winds, wind)
	}

	return winds, true
}

func playersOf(raw json.RawMessage) ([]session.PlayerSpec, bool) {
	if len(raw) == 0 || raw[0] != '[' {
		return nil, false
	}

	var items []json.RawMessage
	err := json.Unmarshal(raw, &items)
	if err != nil || len(items) == 0 || len(items) > tile.MaxSeats {
		return nil, false
	}

	players := make([]session.PlayerSpec, 0, len(items))
	for _, item := range items {
		player, ok := playerOf(item)
		if !ok {
			return nil, false
		}

		players = append(players, player)
	}

	return players, true
}

func playerOf(raw json.RawMessage) (session.PlayerSpec, bool) {
	fields, ok := objectOf(raw, "name", "user_id", "game_ticket", "character")
	if !ok {
		return session.PlayerSpec{}, false
	}

	name, nameOK := stringOf(fields["name"], 1, maxNameLength)
	userID, userOK := stringOf(fields["user_id"], 1, maxUserIDLength)
	ticket, ticketOK := stringOf(fields["game_ticket"], 1, maxTicketLength)
	character, characterOK := characterOf(fields)
	if !nameOK || !userOK || !ticketOK || !characterOK {
		return session.PlayerSpec{}, false
	}

	return session.PlayerSpec{Name: name, UserID: userID, Ticket: ticket, Character: character}, true
}

func characterOf(fields map[string]json.RawMessage) (play.Option[character.ID], bool) {
	raw, present := fields["character"]
	if !present {
		return play.Option[character.ID]{}, true
	}

	if !strictInteger.Match(raw) {
		return play.Option[character.ID]{}, false
	}

	id, err := strconv.Atoi(string(raw))
	if err != nil || !character.IsKnown(id) {
		return play.Option[character.ID]{}, false
	}

	return play.Some(character.ID(id)), true
}

func unique(players []session.PlayerSpec) bool {
	names := map[string]bool{}
	userIDs := map[string]bool{}
	tickets := map[string]bool{}
	for _, p := range players {
		if names[p.Name] || userIDs[p.UserID] || tickets[p.Ticket] {
			return false
		}

		names[p.Name], userIDs[p.UserID], tickets[p.Ticket] = true, true, true
	}

	return true
}
