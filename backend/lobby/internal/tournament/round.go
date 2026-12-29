package tournament

import (
	"cmp"
	"context"
	"math/rand/v2"
	"net/http"
	"slices"
	"strings"
	"time"

	"github.com/MahjongRepository/ronin/backend/lobby/internal/account"
	"github.com/MahjongRepository/ronin/backend/lobby/internal/pairing"
	"github.com/MahjongRepository/ronin/backend/lobby/internal/seating"
	"github.com/MahjongRepository/ronin/backend/lobby/internal/socket"
	"github.com/MahjongRepository/ronin/backend/lobby/internal/web"
)

const (
	roundTimeoutWithinShutdownDrain = 10 * time.Second
	startTimedOut                   = "start_timed_out"
)

type seatingMode string

const (
	seatingRandom seatingMode = "random"
	seatingSwiss  seatingMode = "swiss"
	seatingManual seatingMode = "manual"
)

var roundBotLevels = []seating.BotLevel{seating.BotEasy, seating.BotMedium}

// roundRequest names who plays; a manual seating lists them table by table, each from East to North. Bots is the
// level that fills the seats a draw leaves over or a manual seating leaves empty; without it there are none.
type roundRequest struct {
	Seating seatingMode      `json:"seating"`
	Players []string         `json:"players"`
	Bots    seating.BotLevel `json:"bots"`
}

// tableSeats is one table from East to North, a pairing.Vacant name being a seat for a bot of the level.
type tableSeats struct {
	names []string
	bots  seating.BotLevel
}

func isVacant(name string) bool {
	return name == pairing.Vacant
}

func playersOf(seats []string) []string {
	return slices.DeleteFunc(slices.Clone(seats), isVacant)
}

func vacantWinds(seats []string) []int {
	var winds []int
	for wind, name := range seats {
		if isVacant(name) {
			winds = append(winds, wind)
		}
	}

	return winds
}

func spelledAsAccounts(seats []string, players []*socket.Conn) []string {
	spelled := slices.Clone(seats)
	for i, name := range seats {
		if !isVacant(name) {
			spelled[i], players = players[0].Principal.Username, players[1:]
		}
	}

	return spelled
}

type roundRefusal struct {
	Error   string   `json:"error"`
	Players []string `json:"players,omitempty"`
}

func (r *roundRefusal) status() int {
	switch r.Error {
	case internalError:
		return http.StatusInternalServerError
	case serverUnavailable:
		return http.StatusServiceUnavailable
	default:
		return http.StatusConflict
	}
}

type roundResult struct {
	tableResult
	seats []string
}

type roundTable struct {
	Players []string `json:"players"`
	GameID  string   `json:"game_id,omitempty"`
	Error   string   `json:"error,omitempty"`
}

type roundAnswer struct {
	Tables []roundTable `json:"tables"`
}

func (r roundRequest) isValid() bool {
	switch r.Seating {
	case seatingRandom, seatingSwiss, seatingManual:
	default:
		return false
	}

	takesBots := r.Bots != ""
	if takesBots && !slices.Contains(roundBotLevels, r.Bots) {
		return false
	}

	players := playersOf(r.Players)
	if len(players) == 0 || len(r.Players) > maxTablesPerStart*pairing.TableSize || !areDistinctNames(players) {
		return false
	}

	areTablesFull := len(r.Players)%pairing.TableSize == 0
	hasVacancies := len(players) < len(r.Players)
	if r.Seating == seatingManual {
		return areTablesFull && (takesBots || !hasVacancies) && hasPlayerAtEveryTable(r.Players)
	}

	return !hasVacancies && (takesBots || areTablesFull)
}

func hasPlayerAtEveryTable(seats []string) bool {
	for table := range slices.Chunk(seats, pairing.TableSize) {
		if len(playersOf(table)) == 0 {
			return false
		}
	}

	return true
}

// areDistinctNames compares names as the lookup of online players does, so no two of them find one player.
func areDistinctNames(names []string) bool {
	for i, name := range names {
		if slices.ContainsFunc(names[:i], func(earlier string) bool { return strings.EqualFold(earlier, name) }) {
			return false
		}
	}

	return true
}

func (t *Tournaments) startRound(w http.ResponseWriter, r *http.Request, p *account.Principal) {
	var round roundRequest
	if !t.decodeCheckedBody(w, r, &round) {
		return
	}

	found, ok := t.ownedTournament(w, r, p)
	if !ok {
		return
	}

	if found.FinishedAt != nil {
		web.NoStoreJSON(w, http.StatusConflict, web.ErrorAnswer{Error: tournamentFinished})
		return
	}

	if !round.isValid() {
		web.NoStoreJSON(w, http.StatusBadRequest, web.ErrorAnswer{Error: "invalid_body"})
		return
	}

	results, refusal := t.playRound(r.Context(), found, round)
	if refusal != nil {
		web.NoStoreJSON(w, refusal.status(), refusal)
		return
	}

	answer := roundAnswer{Tables: make([]roundTable, len(results))}
	for i, result := range results {
		answer.Tables[i] = roundTable{Players: result.seats, GameID: result.GameID, Error: result.Error}
	}

	web.NoStoreJSON(w, http.StatusOK, answer)
}

// playRound starts nothing unless every named player is free to play; from then on each table fails alone. It
// outlives ctx, within its own deadline: an owner who plays leaves the page at their own table's start.
func (t *Tournaments) playRound(ctx context.Context, playing *tournament, round roundRequest) ([]roundResult, *roundRefusal) {
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), roundTimeoutWithinShutdownDrain)
	defer cancel()

	players, refusal := t.findFreePlayers(ctx, playing.ID, playersOf(round.Players))
	if refusal != nil {
		return nil, refusal
	}

	tables, err := t.seatRound(ctx, playing.ID, round, players)
	if err != nil {
		t.log.Error("seat a tournament round", "tournament_id", playing.ID, "error", err)
		return nil, &roundRefusal{Error: internalError}
	}

	refusal = t.findBotsRefusal(ctx, playing.ID, round.Bots, tables)
	if refusal != nil {
		return nil, refusal
	}

	t.log.Info("tournament round starting", "tournament_id", playing.ID, "seating", string(round.Seating),
		"tables", len(tables), "bots", round.Bots)
	results := make([]roundResult, len(tables))
	for i, names := range tables {
		seats := tableSeats{names: names, bots: round.Bots}
		results[i] = roundResult{tableResult: t.startRoundTable(ctx, playing, seats), seats: names}
	}

	return results, nil
}

func (t *Tournaments) findBotsRefusal(
	ctx context.Context, tournamentID string, level seating.BotLevel, tables [][]string,
) *roundRefusal {
	if !slices.ContainsFunc(slices.Concat(tables...), isVacant) {
		return nil
	}

	runs, err := t.seating.RunsServerBots(ctx, level)
	switch {
	case err != nil:
		t.log.Error("ask the game server for its bots", "tournament_id", tournamentID, "error", err)
		return &roundRefusal{Error: serverUnavailable}
	case !runs:
		t.log.Warn("tournament round refused, no bots of the level", "tournament_id", tournamentID, "bots", level)
		return &roundRefusal{Error: botsUnavailable}
	}

	return nil
}

func (t *Tournaments) startRoundTable(ctx context.Context, playing *tournament, seats tableSeats) tableResult {
	result := tableResult{Error: startTimedOut}
	if ctx.Err() == nil {
		result = t.startTable(ctx, playing, seats)
	}

	if result.Error != "" {
		t.log.Warn("tournament round table not started", "tournament_id", playing.ID, "players", seats.names, "reason", result.Error)
		t.say(playing.ID, chatEntry{Type: "notice", Notice: "game_not_started", Players: playersOf(seats.names)})
	}

	return result
}

func (t *Tournaments) findFreePlayers(ctx context.Context, tournamentID string, names []string) ([]*socket.Conn, *roundRefusal) {
	if reason, refused := t.isMaintenance(ctx, tournamentID); refused {
		return nil, &roundRefusal{Error: reason}
	}

	players, missing := t.findOnline(tournamentID, names)
	if len(missing) > 0 {
		return nil, &roundRefusal{Error: playersNotOnline, Players: missing}
	}

	if busy := t.playersInGame(ctx, players); len(busy) > 0 {
		return nil, &roundRefusal{Error: playersInGame, Players: busy}
	}

	return players, nil
}

func (t *Tournaments) seatRound(
	ctx context.Context, tournamentID string, round roundRequest, players []*socket.Conn,
) ([][]string, error) {
	switch round.Seating {
	case seatingRandom:
		return pairing.Random(socket.Usernames(players)), nil
	case seatingSwiss:
		if err := t.PollOnce(ctx); err != nil {
			t.log.Warn("poll the game ends before a Swiss draw", "tournament_id", tournamentID, "error", err)
		}

		games, err := listGames(ctx, t.db, tournamentID)
		if err != nil {
			return nil, err
		}

		return seatSwiss(games, players), nil
	case seatingManual:
	}

	return slices.Collect(slices.Chunk(spelledAsAccounts(round.Players, players), pairing.TableSize)), nil
}

func seatSwiss(games []game, players []*socket.Conn) [][]string {
	names := map[string]string{}
	ids := make([]string, len(players))
	for i, c := range players {
		ids[i] = c.Principal.UserID
		names[ids[i]] = c.Principal.Username
	}

	totals := map[string]int{}
	var earlier [][]string
	for _, g := range games {
		seated, completed := completedTable(g)
		if !completed {
			continue
		}

		earlier = append(earlier, seated)
		for _, s := range g.Result {
			totals[s.UserID] += *s.FinalScore
		}
	}

	rand.Shuffle(len(ids), func(i, j int) { ids[i], ids[j] = ids[j], ids[i] })
	slices.SortStableFunc(ids, func(a, b string) int { return cmp.Compare(totals[b], totals[a]) })

	tables := pairing.Swiss(ids, earlier)
	for _, table := range tables {
		for wind, id := range table {
			table[wind] = names[id]
		}
	}

	return tables
}

func completedTable(g game) ([]string, bool) {
	idOfName := map[string]string{}
	for _, s := range g.Result {
		if s.FinalScore == nil {
			return nil, false
		}

		idOfName[s.Name] = s.UserID
	}

	seated := make([]string, len(g.Players))
	for wind, name := range g.Players {
		seated[wind] = idOfName[name]
	}

	return seated, len(g.Result) > 0
}
