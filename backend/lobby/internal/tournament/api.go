package tournament

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"slices"
	"sync"
	"time"

	"github.com/coder/websocket"

	"github.com/MahjongRepository/ronin/backend/lobby/internal/account"
	"github.com/MahjongRepository/ronin/backend/lobby/internal/db"
	"github.com/MahjongRepository/ronin/backend/lobby/internal/gameserver"
	"github.com/MahjongRepository/ronin/backend/lobby/internal/pairing"
	"github.com/MahjongRepository/ronin/backend/lobby/internal/seating"
	"github.com/MahjongRepository/ronin/backend/lobby/internal/socket"
	"github.com/MahjongRepository/ronin/backend/lobby/internal/web"
)

const (
	maxTablesPerStart = 40
	invalidGames      = "games must be 1 to 40 tables of 4 distinct non-empty usernames"
	invalidDraw       = "seating must be random or swiss, with players a list of 4 to 160 distinct usernames, a multiple of 4, " +
		"or of 1 to 160 with bots, easy or medium"
	maintenanceMode   = "maintenance_mode"
	playersNotOnline  = "players_not_online"
	playersInGame     = "players_in_game"
	botsUnavailable   = "bots_unavailable"
	serverUnavailable = "game_server_unavailable"
)

type snapshotAnswer struct {
	ID         string   `json:"id"`
	Name       string   `json:"name"`
	FinishedAt *float64 `json:"finished_at"`
	Online     []string `json:"online"`
	Games      []game   `json:"games"`
}

type tableResult struct {
	GameID  string   `json:"game_id,omitempty"`
	Error   string   `json:"error,omitempty"`
	Players []string `json:"players,omitempty"`
	Table   []string `json:"table,omitempty"`
}

type startRequest struct {
	Games [][]string `json:"games"`
	roundRequest
}

type gameStarted struct {
	Type     string   `json:"type"`
	GameID   string   `json:"game_id"`
	GameType string   `json:"game_type"`
	Players  []string `json:"players"`
}

type pageGameStarted struct {
	gameStarted
	ObserveDelaySeconds int  `json:"observe_delay_seconds"`
	Turbo               bool `json:"turbo"`
}

func (t *Tournaments) apiOwnedTournament(w http.ResponseWriter, r *http.Request, p *account.Principal) (*tournament, bool) {
	found, err := findTournament(r.Context(), t.db, r.PathValue("tournament_id"))
	switch {
	case err != nil:
		t.log.Error("read a tournament", "error", err)
		web.JSON(w, http.StatusInternalServerError, web.ErrorAnswer{Error: internalError})
		return nil, false
	case found == nil || found.OwnerUserID != p.UserID:
		web.JSON(w, http.StatusNotFound, web.ErrorAnswer{Error: tournamentNotFound})
		return nil, false
	}

	return found, true
}

func (t *Tournaments) snapshot(w http.ResponseWriter, r *http.Request, p *account.Principal) {
	found, ok := t.apiOwnedTournament(w, r, p)
	if !ok {
		return
	}

	games, err := listGames(r.Context(), t.db, found.ID)
	if err != nil {
		t.log.Error("list a tournament's games", "tournament_id", found.ID, "error", err)
		web.JSON(w, http.StatusInternalServerError, web.ErrorAnswer{Error: internalError})
		return
	}

	t.mu.Lock()
	online := t.onlineNamesLocked(found.ID)
	t.mu.Unlock()

	if games == nil {
		games = []game{}
	}

	web.JSON(w, http.StatusOK, snapshotAnswer{ID: found.ID, Name: found.Name, FinishedAt: found.FinishedAt, Online: online, Games: games})
}

func parseStart(raw []byte) (startRequest, string) {
	decoder := json.NewDecoder(bytes.NewReader(raw))
	decoder.DisallowUnknownFields()
	var body startRequest
	if decoder.Decode(&body) != nil || !errors.Is(decoder.Decode(&struct{}{}), io.EOF) {
		return startRequest{}, invalidGames
	}

	if body.isDraw() {
		if body.Games != nil || body.Seating == seatingManual || !body.isValid() {
			return startRequest{}, invalidDraw
		}

		return body, ""
	}

	if !areTables(body.Games) {
		return startRequest{}, invalidGames
	}

	return body, ""
}

func (r startRequest) isDraw() bool {
	return r.Seating != "" || r.Players != nil || r.Bots != ""
}

func areTables(tables [][]string) bool {
	if len(tables) < 1 || len(tables) > maxTablesPerStart {
		return false
	}

	for _, table := range tables {
		if len(table) != pairing.TableSize || slices.Contains(table, "") || !areDistinctNames(table) {
			return false
		}
	}

	return true
}

func (t *Tournaments) startGames(w http.ResponseWriter, r *http.Request, p *account.Principal) {
	found, ok := t.apiOwnedTournament(w, r, p)
	if !ok {
		return
	}

	if found.FinishedAt != nil {
		web.JSON(w, http.StatusConflict, web.ErrorAnswer{Error: tournamentFinished})
		return
	}

	raw, ok := web.ReadBody(w, r)
	if !ok {
		return
	}

	start, invalid := parseStart(raw)
	if invalid != "" {
		web.JSON(w, http.StatusBadRequest, web.ErrorAnswer{Error: invalid})
		return
	}

	if start.isDraw() {
		t.startDrawnGames(w, r, found, start.roundRequest)
		return
	}

	results := make([]tableResult, len(start.Games))
	for i, names := range start.Games {
		results[i] = t.startTable(r.Context(), found, tableSeats{names: names})
	}

	web.JSON(w, http.StatusOK, map[string][]tableResult{"results": results})
}

func (t *Tournaments) startDrawnGames(w http.ResponseWriter, r *http.Request, playing *tournament, round roundRequest) {
	drawn, refusal := t.playRound(r.Context(), playing, round)
	if refusal != nil {
		web.JSON(w, refusal.status(), refusal)
		return
	}

	results := make([]tableResult, len(drawn))
	for i, result := range drawn {
		results[i] = result.tableResult
		if result.Error != "" {
			results[i].Table = result.seats
		}
	}

	web.JSON(w, http.StatusOK, map[string][]tableResult{"results": results})
}

func (t *Tournaments) isMaintenance(ctx context.Context, tournamentID string) (string, bool) {
	maintenance, err := db.MaintenanceMode(ctx, t.db)
	switch {
	case err != nil:
		t.log.Error("read maintenance mode", "tournament_id", tournamentID, "error", err)
		return internalError, true
	case maintenance:
		t.log.Info("tournament table refused, maintenance mode", "tournament_id", tournamentID)
		return maintenanceMode, true
	}

	return "", false
}

// startTable starts one table's game, East to North in the seats' order, and announces it; maintenance is
// checked again right before the start, so a switch turned on during the playing lookups stops it.
func (t *Tournaments) startTable(ctx context.Context, playing *tournament, seats tableSeats) tableResult {
	tournamentID := playing.ID
	if reason, refused := t.isMaintenance(ctx, tournamentID); refused {
		return tableResult{Error: reason}
	}

	players, missing := t.findOnline(tournamentID, playersOf(seats.names))
	if len(missing) > 0 {
		t.log.Info("tournament table refused, players not online", "tournament_id", tournamentID, "players", missing)
		return tableResult{Error: playersNotOnline, Players: missing}
	}

	if busy := t.playersInGame(ctx, players); len(busy) > 0 {
		t.log.Info("tournament table refused, players in a game", "tournament_id", tournamentID, "players", busy)
		return tableResult{Error: playersInGame, Players: busy}
	}

	if reason, refused := t.isMaintenance(ctx, tournamentID); refused {
		return tableResult{Error: reason}
	}

	botWinds := vacantWinds(seats.names)
	created, err := t.seating.StartGame(ctx, players, seating.StartOptions{
		Mode: gameserver.FourPlayer, FixedSeats: true, Table: &playing.Table,
		Bots: slices.Repeat([]seating.BotLevel{seats.bots}, len(botWinds)), BotWinds: botWinds,
	})
	if err != nil {
		reason := internalError
		if startErr, ok := errors.AsType[*seating.StartError](err); ok {
			reason = startErr.Reason
		}

		t.log.Info("tournament table failed to start", "tournament_id", tournamentID, "reason", reason)
		return tableResult{Error: reason}
	}

	gameID, names := created.ID, spelledAsAccounts(seats.names, players)
	for i, wind := range botWinds {
		names[wind] = created.BotNames[i]
	}

	started := game{
		GameID: gameID, TournamentID: tournamentID, Table: playing.Table,
		Players: names, CreatedAt: epochSeconds(time.Now()),
	}
	if err = addGame(context.WithoutCancel(ctx), t.db, started); err != nil {
		t.log.Error("record a tournament game", "tournament_id", tournamentID, "game_id", gameID, "error", err)
	}

	t.announceStart(started, players)

	t.log.Info("tournament game started", "tournament_id", tournamentID, "game_id", gameID, "players", started.Players)
	return tableResult{GameID: gameID, Players: started.Players}
}

func (t *Tournaments) findOnline(tournamentID string, names []string) (players []*socket.Conn, missing []string) {
	t.mu.Lock()
	defer t.mu.Unlock()

	for _, name := range names {
		if c := t.findOnlineLocked(tournamentID, name); c != nil {
			players = append(players, c)
		} else {
			missing = append(missing, name)
		}
	}

	return players, missing
}

func (t *Tournaments) playersInGame(ctx context.Context, players []*socket.Conn) []string {
	playing := make([]bool, len(players))
	var lookups sync.WaitGroup
	for i, c := range players {
		lookups.Go(func() { playing[i] = t.gameServer.IsPlaying(ctx, c.Principal.UserID) })
	}
	lookups.Wait()

	var busy []string
	for i, c := range players {
		if playing[i] {
			busy = append(busy, c.Principal.Username)
		}
	}

	return busy
}

// announceStart also gives the game to a player's page that replaced the one the start went to: it joined before
// the game was tracked, so it is closed for a retry and only its next join hands the game back.
func (t *Tournaments) announceStart(started game, players []*socket.Conn) {
	t.mu.Lock()
	defer t.mu.Unlock()

	for _, c := range players {
		t.disconnectLocked(started.TournamentID, c)
		if newest := t.newestPages[started.TournamentID][c.Principal.UserID]; newest != c.PageID {
			t.sockets.TakePlace(c.Principal.UserID, newest)
		}
	}

	for _, name := range socket.Usernames(players) {
		if c := t.findOnlineLocked(started.TournamentID, name); c != nil {
			t.disconnectLocked(started.TournamentID, c)
			c.Close(websocket.StatusTryAgainLater, "")
		}
	}

	t.tracked[started.GameID] = started
	event := gameStarted{Type: "game_started", GameID: started.GameID, GameType: started.gameType(), Players: started.Players}
	t.sendToSubscribersLocked(started.TournamentID, event)
	t.sendToPlayersLocked(started.TournamentID, pageGameStarted{
		gameStarted: event, ObserveDelaySeconds: started.Table.ObserveDelaySeconds(), Turbo: started.Table.IsTurbo(),
	}, nil)
	t.publishLocked(started.TournamentID, t.presenceLocked(started.TournamentID), nil)
	t.sayLocked(started.TournamentID, chatEntry{Type: "notice", Notice: "game_started", Players: started.Players})
}
