package games

import (
	"cmp"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"slices"

	"github.com/MahjongRepository/ronin/backend/game_v2/internal/lobby/account"
	"github.com/MahjongRepository/ronin/backend/game_v2/internal/lobby/web"
	"github.com/MahjongRepository/ronin/backend/game_v2/internal/store"
)

var leadingGameTypes = [...]string{"hanchan", "tonpusen"}

type statsCategory struct {
	GameType string `json:"game_type"`
	store.PlayerStats
}

func gameTypeRank(gameType string) int {
	if i := slices.Index(leadingGameTypes[:], gameType); i >= 0 {
		return i
	}

	return len(leadingGameTypes)
}

func compareCategories(a, b statsCategory) int {
	return cmp.Or(cmp.Compare(gameTypeRank(a.GameType), gameTypeRank(b.GameType)), cmp.Compare(a.GameType, b.GameType))
}

func decodeStats(gameType, data string) (statsCategory, error) {
	category := statsCategory{GameType: gameType}
	err := json.Unmarshal([]byte(data), &category.PlayerStats)
	if err != nil {
		return statsCategory{}, fmt.Errorf("decode %s stats: %w", gameType, err)
	}

	return category, nil
}

type statsCard struct {
	Username   string          `json:"username"`
	IsBot      bool            `json:"is_bot"`
	Categories []statsCategory `json:"categories"`
}

func statsCardWhere(ctx context.Context, conn *sql.DB, where, value string) (card *statsCard, err error) {
	var userID string
	card = &statsCard{Categories: []statsCategory{}}
	err = conn.QueryRowContext(ctx, "SELECT id, username, account_type = 'bot' FROM players WHERE "+where, value).
		Scan(&userID, &card.Username, &card.IsBot)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}

	if err != nil {
		return nil, fmt.Errorf("read a stats card's player: %w", err)
	}

	rows, err := conn.QueryContext(ctx, "SELECT game_type, data FROM player_stats WHERE user_id = ?", userID)
	if err != nil {
		return nil, fmt.Errorf("read the stats of %s: %w", card.Username, err)
	}
	defer func() { err = errors.Join(err, rows.Close()) }()

	for rows.Next() {
		var gameType, data string
		err = rows.Scan(&gameType, &data)
		if err != nil {
			return nil, fmt.Errorf("read the stats of %s: %w", card.Username, err)
		}

		category, decodeErr := decodeStats(gameType, data)
		if decodeErr != nil {
			return nil, decodeErr
		}

		card.Categories = append(card.Categories, category)
	}

	slices.SortFunc(card.Categories, compareCategories)
	return card, rows.Err()
}

func (g *Games) answerCard(w http.ResponseWriter, r *http.Request, card *statsCard, err error) {
	switch {
	case err != nil:
		g.site.Fail(w, r, err)
	case card == nil:
		web.NoStoreJSON(w, http.StatusNotFound, web.ErrorAnswer{Error: "player_not_found"})
	default:
		web.NoStoreJSON(w, http.StatusOK, card)
	}
}

func (g *Games) ownStats(w http.ResponseWriter, r *http.Request, p *account.Principal) {
	if p.IsGuest {
		web.NoStoreJSON(w, http.StatusForbidden, web.ErrorAnswer{Error: "guest_account"})
		return
	}

	card, err := statsCardWhere(r.Context(), g.db, "id = ?", p.UserID)
	g.answerCard(w, r, card, err)
}

func (g *Games) playerStats(w http.ResponseWriter, r *http.Request, _ *account.Principal) {
	card, err := statsCardWhere(r.Context(), g.db, "username = ? COLLATE NOCASE", r.PathValue("username"))
	g.answerCard(w, r, card, err)
}

type playersTableRow struct {
	Username   string `json:"username"`
	IsBot      bool   `json:"is_bot"`
	GameType   string `json:"game_type"`
	Places     [4]int `json:"places"`
	Rounds     int    `json:"rounds"`
	WinsRiichi int    `json:"wins_riichi"`
	WinsOpen   int    `json:"wins_open"`
	WinsDama   int    `json:"wins_dama"`
	DealIns    int    `json:"deal_ins"`
	Riichi     int    `json:"riichi"`
	Called     int    `json:"called"`
	ScoreDelta int    `json:"score_delta"`
}

type playersTableAnswer struct {
	Players []playersTableRow `json:"players"`
}

func playersTableRows(ctx context.Context, conn *sql.DB) (table []playersTableRow, err error) {
	rows, err := conn.QueryContext(ctx, "SELECT p.username, p.account_type = 'bot', s.game_type, s.data "+
		"FROM player_stats s JOIN players p ON p.id = s.user_id ORDER BY p.username, s.game_type")
	if err != nil {
		return nil, fmt.Errorf("read the players table: %w", err)
	}
	defer func() { err = errors.Join(err, rows.Close()) }()

	table = []playersTableRow{}
	for rows.Next() {
		var username, gameType, data string
		var isBot bool
		err = rows.Scan(&username, &isBot, &gameType, &data)
		if err != nil {
			return nil, fmt.Errorf("read the players table: %w", err)
		}

		category, decodeErr := decodeStats(gameType, data)
		if decodeErr != nil {
			return nil, decodeErr
		}

		s := category.PlayerStats
		table = append(table, playersTableRow{
			Username: username, IsBot: isBot, GameType: gameType, Places: s.Places,
			Rounds: s.Rounds, WinsRiichi: s.WinsRiichi, WinsOpen: s.WinsOpen, WinsDama: s.WinsDama, DealIns: s.DealIns,
			Riichi: s.Riichi, Called: s.Called, ScoreDelta: s.ScoreDelta,
		})
	}

	return table, rows.Err()
}

func (g *Games) playersTable(w http.ResponseWriter, r *http.Request, _ *account.Principal) {
	rows, err := playersTableRows(r.Context(), g.db)
	if err != nil {
		g.site.Fail(w, r, err)
		return
	}

	web.NoStoreJSON(w, http.StatusOK, playersTableAnswer{Players: rows})
}
