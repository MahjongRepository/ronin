package server

import (
	"encoding/json"
	"regexp"
	"strconv"
	"unicode/utf8"

	"github.com/MahjongRepository/ronin/backend/game_v2/engine/play"
	"github.com/MahjongRepository/ronin/backend/game_v2/engine/tile"
	"github.com/MahjongRepository/ronin/backend/game_v2/internal/replayfile"
	"github.com/MahjongRepository/ronin/backend/game_v2/internal/session"
	"github.com/MahjongRepository/ronin/backend/game_v2/internal/wire"
)

const (
	defaultAIPlayers = 3
	maxAIPlayers     = tile.SeatCount - 1
	maxNameLength    = 50
	maxUserIDLength  = 100
	maxTicketLength  = 2000
)

var strictInteger = regexp.MustCompile(`^-?[0-9]+$`)

type createGameRequest struct {
	gameID     string
	players    []session.PlayerSpec
	seating    session.Seating
	unattended session.Unattended
}

func parseCreateGame(body []byte) (createGameRequest, bool) {
	fields, ok := objectOf(body, "game_id", "num_ai_players", "players", "fixed_seats", "abandon_without_humans")
	if !ok {
		return createGameRequest{}, false
	}

	gameID, ok := stringOf(fields["game_id"], 0, 0)
	if !ok || !replayfile.IsValidGameID(gameID) {
		return createGameRequest{}, false
	}

	aiPlayers, ok := aiPlayersOf(fields)
	if !ok {
		return createGameRequest{}, false
	}

	players, ok := playersOf(fields["players"])
	if !ok || len(players) != tile.SeatCount-aiPlayers || !unique(players) {
		return createGameRequest{}, false
	}

	fixed, fixedOK := boolOf(fields["fixed_seats"])
	abandons, abandonsOK := boolOf(fields["abandon_without_humans"])
	if !fixedOK || !abandonsOK {
		return createGameRequest{}, false
	}

	request := createGameRequest{gameID: gameID, players: players}
	if fixed {
		request.seating = session.SeatingFixed
	}

	if abandons {
		request.unattended = session.UnattendedAbandons
	}

	return request, true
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

func aiPlayersOf(fields map[string]json.RawMessage) (int, bool) {
	raw, present := fields["num_ai_players"]
	if !present {
		return defaultAIPlayers, true
	}

	if !strictInteger.Match(raw) {
		return 0, false
	}

	n, err := strconv.Atoi(string(raw))
	if err != nil || n < 0 || n > maxAIPlayers {
		return 0, false
	}

	return n, true
}

func playersOf(raw json.RawMessage) ([]session.PlayerSpec, bool) {
	if len(raw) == 0 || raw[0] != '[' {
		return nil, false
	}

	var items []json.RawMessage
	err := json.Unmarshal(raw, &items)
	if err != nil || len(items) == 0 || len(items) > tile.SeatCount {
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
	fields, ok := objectOf(raw, "name", "user_id", "game_ticket", "character", "bot")
	if !ok {
		return session.PlayerSpec{}, false
	}

	name, nameOK := stringOf(fields["name"], 1, maxNameLength)
	userID, userOK := stringOf(fields["user_id"], 1, maxUserIDLength)
	ticket, ticketOK := stringOf(fields["game_ticket"], 1, maxTicketLength)
	character, characterOK := characterOf(fields)
	bot, botOK := boolOf(fields["bot"])
	if !nameOK || !userOK || !ticketOK || !characterOK || !botOK {
		return session.PlayerSpec{}, false
	}

	return session.PlayerSpec{Name: name, UserID: userID, Ticket: ticket, Character: character, Bot: bot}, true
}

func characterOf(fields map[string]json.RawMessage) (play.Option[wire.CharacterID], bool) {
	raw, present := fields["character"]
	if !present {
		return play.Option[wire.CharacterID]{}, true
	}

	if !strictInteger.Match(raw) {
		return play.Option[wire.CharacterID]{}, false
	}

	id, err := strconv.Atoi(string(raw))
	if err != nil || !wire.IsKnownCharacter(id) {
		return play.Option[wire.CharacterID]{}, false
	}

	return play.Some(wire.CharacterID(id)), true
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
