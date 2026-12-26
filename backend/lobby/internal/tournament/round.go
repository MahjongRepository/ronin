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

// roundRequest names who plays; a manual seating lists them table by table, each from East to North.
type roundRequest struct {
	Seating seatingMode `json:"seating"`
	Players []string    `json:"players"`
}

type roundRefusal struct {
	Error   string   `json:"error"`
	Players []string `json:"players,omitempty"`
}

func (r *roundRefusal) status() int {
	if r.Error == internalError {
		return http.StatusInternalServerError
	}

	return http.StatusConflict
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

	if len(r.Players) == 0 || len(r.Players)%pairing.TableSize != 0 || len(r.Players) > maxTablesPerStart*pairing.TableSize {
		return false
	}

	return areDistinctNames(r.Players)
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

	players, refusal := t.findFreePlayers(ctx, playing.ID, round.Players)
	if refusal != nil {
		return nil, refusal
	}

	tables, err := t.seatRound(ctx, playing.ID, round.Seating, players)
	if err != nil {
		t.log.Error("seat a tournament round", "tournament_id", playing.ID, "error", err)
		return nil, &roundRefusal{Error: internalError}
	}

	t.log.Info("tournament round starting", "tournament_id", playing.ID, "seating", string(round.Seating), "tables", len(tables))
	results := make([]roundResult, len(tables))
	for i, seats := range tables {
		results[i] = roundResult{tableResult: t.startRoundTable(ctx, playing, seats), seats: seats}
	}

	return results, nil
}

func (t *Tournaments) startRoundTable(ctx context.Context, playing *tournament, seats []string) tableResult {
	result := tableResult{Error: startTimedOut}
	if ctx.Err() == nil {
		result = t.startTable(ctx, playing, seats)
	}

	if result.Error != "" {
		t.log.Warn("tournament round table not started", "tournament_id", playing.ID, "players", seats, "reason", result.Error)
		t.say(playing.ID, chatEntry{Type: "notice", Notice: "game_not_started", Players: seats})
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
	ctx context.Context, tournamentID string, mode seatingMode, players []*socket.Conn,
) ([][]string, error) {
	names := socket.Usernames(players)
	switch mode {
	case seatingRandom:
		return pairing.Random(names), nil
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

	return slices.Collect(slices.Chunk(names, pairing.TableSize)), nil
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
