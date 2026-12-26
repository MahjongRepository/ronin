package tournament

import (
	"cmp"
	"context"
	"math/rand/v2"
	"net/http"
	"slices"
	"strings"

	"github.com/MahjongRepository/ronin/backend/lobby/internal/account"
	"github.com/MahjongRepository/ronin/backend/lobby/internal/pairing"
	"github.com/MahjongRepository/ronin/backend/lobby/internal/socket"
	"github.com/MahjongRepository/ronin/backend/lobby/internal/web"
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

	if len(r.Players) == 0 || len(r.Players)%tableSize != 0 || len(r.Players) > maxTablesPerStart*tableSize {
		return false
	}

	seen := map[string]struct{}{}
	for _, name := range r.Players {
		seen[strings.ToLower(name)] = struct{}{}
	}

	return len(seen) == len(r.Players)
}

// startRound starts nothing unless every named player is free to play; from then on each table fails alone. It
// outlives the request, since an owner who plays leaves the page as soon as their own table starts.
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

	ctx := context.WithoutCancel(r.Context())
	players, refusal := t.findFreePlayers(ctx, found.ID, round.Players)
	if refusal != nil {
		web.NoStoreJSON(w, http.StatusConflict, refusal)
		return
	}

	tables, err := t.seatRound(ctx, found.ID, round.Seating, players)
	if err != nil {
		t.fail(w, "seat a tournament round", err)
		return
	}

	t.log.Info("tournament round starting", "tournament_id", found.ID, "owner", p.Username,
		"seating", string(round.Seating), "tables", len(tables))
	answer := roundAnswer{Tables: make([]roundTable, len(tables))}
	for i, names := range tables {
		result := t.startTable(ctx, found, names)
		answer.Tables[i] = roundTable{Players: names, GameID: result.GameID, Error: result.Error}
	}

	web.NoStoreJSON(w, http.StatusOK, answer)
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
		games, err := listGames(ctx, t.db, tournamentID)
		if err != nil {
			return nil, err
		}

		return seatSwiss(games, players), nil
	case seatingManual:
	}

	return slices.Collect(slices.Chunk(names, tableSize)), nil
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
