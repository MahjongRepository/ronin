package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"

	"github.com/MahjongRepository/ronin/backend/internal/playerstats"
	"github.com/MahjongRepository/ronin/backend/internal/ranks"
)

const (
	selectPlayerRankSQL = "SELECT rank, points, lasts_in_a_row, solo_games, solo_places, people_games, people_places " +
		"FROM player_ranks WHERE user_id = ? AND seats = ?"
	replacePlayerRankSQL = "INSERT OR REPLACE INTO player_ranks (user_id, seats, rank, points, lasts_in_a_row, " +
		"solo_games, solo_places, people_games, people_places) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
)

var errUnknownRank = errors.New("unknown rank")

type Settled struct {
	Before  ranks.Progress
	Outcome ranks.Outcome
}

type playerRank struct {
	progress     ranks.Progress
	soloGames    int
	soloPlaces   int
	peopleGames  int
	peoplePlaces int
}

type rankReader interface {
	rowQuerier
	QueryRowContext(ctx context.Context, query string, args ...any) *sql.Row
}

func (s GameStart) RankedGame() ranks.Game {
	return ranks.Game{
		Seats:  len(s.Seats),
		Tonpuu: s.GameType == GameTypeTonpusen || s.GameType == GameTypeSanmaTonpusen,
	}
}

func (db *DB) RegisteredProgressBySeat(ctx context.Context, start GameStart) (map[int]ranks.Progress, error) {
	stored, err := registeredRanksBySeat(ctx, db.conn, start.Seats)
	if err != nil {
		return nil, fmt.Errorf("read the ranks of game %s: %w", start.GameID, err)
	}

	progress := make(map[int]ranks.Progress, len(stored))
	for seat, rank := range stored {
		progress[seat] = rank.progress
	}

	return progress, nil
}

func registeredRanksBySeat(ctx context.Context, q rankReader, seats []Player) (map[int]playerRank, error) {
	accounts, err := registeredAccounts(ctx, q, userIDsOf(seats))
	if err != nil {
		return nil, err
	}

	bySeat := make(map[int]playerRank, len(seats))
	for seat, player := range seats {
		if accounts[player.UserID] != playerstats.People {
			continue
		}

		bySeat[seat], err = readPlayerRank(ctx, q, player.UserID, len(seats))
		if err != nil {
			return nil, fmt.Errorf("read the rank of %s: %w", player.UserID, err)
		}
	}

	return bySeat, nil
}

func readPlayerRank(ctx context.Context, q rankReader, userID string, seats int) (playerRank, error) {
	var stored playerRank
	var code string
	err := q.QueryRowContext(ctx, selectPlayerRankSQL, userID, seats).Scan(&code, &stored.progress.Points,
		&stored.progress.LastsInARow, &stored.soloGames, &stored.soloPlaces, &stored.peopleGames, &stored.peoplePlaces)
	if errors.Is(err, sql.ErrNoRows) {
		return playerRank{}, nil
	}

	if err != nil {
		return playerRank{}, err
	}

	rank, isKnown := ranks.ByCode(code)
	if !isKnown {
		return playerRank{}, fmt.Errorf("%w %q", errUnknownRank, code)
	}

	stored.progress.Rank = rank
	return stored, nil
}

func settleRanks(
	ctx context.Context, tx *sql.Tx, start GameStart, placements []Placement,
) (settled map[int]Settled, after map[int]playerRank, err error) {
	before, err := registeredRanksBySeat(ctx, tx, start.Seats)
	if err != nil {
		return nil, nil, err
	}

	settled, after = make(map[int]Settled, len(before)), make(map[int]playerRank, len(before))
	againstPeople := peopleCount(start.Seats) > 1
	for _, placement := range placements {
		stored, registered := before[placement.Seat]
		if !registered {
			continue
		}

		outcome := stored.progress.Settle(placement.Place, start.RankedGame())
		settled[placement.Seat] = Settled{Before: stored.progress, Outcome: outcome}

		stored.progress = outcome.After
		if againstPeople {
			stored.peopleGames++
			stored.peoplePlaces += placement.Place
		} else {
			stored.soloGames++
			stored.soloPlaces += placement.Place
		}

		after[placement.Seat] = stored
	}

	return settled, after, nil
}

func peopleCount(seats []Player) int {
	people := 0
	for _, player := range seats {
		if player.UserID != "" {
			people++
		}
	}

	return people
}

func writePlayerRanks(ctx context.Context, tx *sql.Tx, seats []Player, after map[int]playerRank) error {
	for seat, rank := range after {
		userID := seats[seat].UserID
		_, err := tx.ExecContext(ctx, replacePlayerRankSQL, userID, len(seats),
			rank.progress.Rank.Code(), rank.progress.Points, rank.progress.LastsInARow,
			rank.soloGames, rank.soloPlaces, rank.peopleGames, rank.peoplePlaces)
		if err != nil {
			return fmt.Errorf("write the rank of %s: %w", userID, err)
		}
	}

	return nil
}
