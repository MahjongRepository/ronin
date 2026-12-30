package account

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"uuid"

	"golang.org/x/crypto/bcrypt"

	"github.com/MahjongRepository/ronin/backend/internal/database"
	"github.com/MahjongRepository/ronin/backend/internal/ranks"
)

const (
	accountHuman = "human"
	accountBot   = "bot"
)

type Player struct {
	UserID       string
	Username     string
	PasswordHash sql.NullString
	AccountType  string
	APIKeyHash   sql.NullString
	IsAdmin      bool
}

const selectPlayerSQL = "SELECT id, username, password_hash, account_type, api_key_hash, is_admin FROM players "

var (
	errHumanAccount = errors.New("the username belongs to a human account")
	errUnknownRank  = errors.New("a player has a rank the lobby does not know")
)

func findPlayer(ctx context.Context, conn *database.DB, where string, value string) (*Player, error) {
	var p Player
	err := conn.QueryRowContext(ctx, selectPlayerSQL+where, value).Scan(
		&p.UserID, &p.Username, &p.PasswordHash, &p.AccountType, &p.APIKeyHash, &p.IsAdmin)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}

	if err != nil {
		return nil, fmt.Errorf("read a player: %w", err)
	}

	return &p, nil
}

func playerByUsername(ctx context.Context, conn *database.DB, username string) (*Player, error) {
	return findPlayer(ctx, conn, "WHERE username = ? COLLATE NOCASE", username)
}

func playerByID(ctx context.Context, conn *database.DB, userID string) (*Player, error) {
	return findPlayer(ctx, conn, "WHERE id = ?", userID)
}

func playerByAPIKeyHash(ctx context.Context, conn *database.DB, keyHash string) (*Player, error) {
	return findPlayer(ctx, conn, "WHERE api_key_hash = ?", keyHash)
}

func insertPlayer(ctx context.Context, tx *sql.Tx, p Player) error {
	_, err := tx.ExecContext(ctx,
		"INSERT INTO players (id, username, password_hash, account_type, api_key_hash, is_admin) "+
			"VALUES (?, ?, ?, ?, ?, ?)",
		p.UserID, p.Username, p.PasswordHash, p.AccountType, p.APIKeyHash, p.IsAdmin)
	if err != nil {
		return fmt.Errorf("insert player %s: %w", p.Username, err)
	}

	return nil
}

func setAPIKeyHash(ctx context.Context, conn *database.DB, userID, keyHash string) error {
	return conn.Write(ctx, func(tx *sql.Tx) error { return updateAPIKeyHash(ctx, tx, userID, keyHash) })
}

func updateAPIKeyHash(ctx context.Context, tx *sql.Tx, userID, keyHash string) error {
	_, err := tx.ExecContext(ctx, "UPDATE players SET api_key_hash = ? WHERE id = ?", keyHash, userID)
	return err
}

const selectCharacterSQL = "SELECT character FROM players WHERE id = ?"

func scanCharacter(row *sql.Row) (*int64, error) {
	var saved *int64
	err := row.Scan(&saved)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return nil, fmt.Errorf("read a player's character: %w", err)
	}

	return saved, nil
}

func setCharacter(ctx context.Context, conn *database.DB, userID string, character int) error {
	return conn.Write(ctx, func(tx *sql.Tx) error {
		_, err := tx.ExecContext(ctx, "UPDATE players SET character = ? WHERE id = ?", character, userID)
		return err
	})
}

// SaveBotLevel keeps the level a bot last declared, which tells the game server what kind of opponent it is.
func SaveBotLevel(ctx context.Context, conn *database.DB, userID, level string) error {
	return conn.Write(ctx, func(tx *sql.Tx) error {
		_, err := tx.ExecContext(ctx, "UPDATE players SET bot_level = ?1 WHERE id = ?2 AND bot_level IS NOT ?1", level, userID)
		return err
	})
}

// Characters answers the saved character of each of userIDs that has one; guests and players who never
// picked one are absent.
func Characters(ctx context.Context, conn *database.DB, userIDs []string) (map[string]int, error) {
	characters := map[string]int{}
	for _, userID := range userIDs {
		saved, err := scanCharacter(conn.QueryRowContext(ctx, selectCharacterSQL, userID))
		if err != nil {
			return nil, err
		}

		if saved != nil {
			characters[userID] = int(*saved)
		}
	}

	return characters, nil
}

func LowestRank(ctx context.Context, conn *database.DB, userIDs []string, seats int) (ranks.Rank, error) {
	lowest := ranks.Dan7
	for _, userID := range userIDs {
		progress, err := RankProgress(ctx, conn, userID, seats)
		if err != nil {
			return ranks.Kyu2, err
		}

		lowest = min(lowest, progress.Rank)
	}

	return lowest, nil
}

func RankProgress(ctx context.Context, conn *database.DB, userID string, seats int) (ranks.Progress, error) {
	var progress ranks.Progress
	var code string
	err := conn.QueryRowContext(ctx, "SELECT rank, points, lasts_in_a_row FROM player_ranks WHERE user_id = ? AND seats = ?", userID, seats).
		Scan(&code, &progress.Points, &progress.LastsInARow)
	if errors.Is(err, sql.ErrNoRows) {
		return ranks.Progress{}, nil
	}

	if err != nil {
		return ranks.Progress{}, fmt.Errorf("read a player's rank: %w", err)
	}

	rank, isKnown := ranks.ByCode(code)
	if !isKnown {
		return ranks.Progress{}, fmt.Errorf("%w: %q", errUnknownRank, code)
	}

	progress.Rank = rank
	return progress, nil
}

// IssueBotAPIKey gives the bot named name a fresh API key, registering it when missing, and returns the
// raw key, which is never stored; a human's name is refused.
func IssueBotAPIKey(ctx context.Context, conn *database.DB, name string) (string, error) {
	existing, err := playerByUsername(ctx, conn, name)
	if err != nil {
		return "", err
	}

	key, keyHash := newToken()
	if existing == nil {
		if codeErr := validateBotName(name); codeErr != nil {
			return "", codeErr
		}

		return key, conn.Write(ctx, func(tx *sql.Tx) error {
			return insertPlayer(ctx, tx, Player{
				UserID:      uuid.NewV4().String(),
				Username:    name,
				AccountType: accountBot,
				APIKeyHash:  sql.NullString{String: keyHash, Valid: true},
			})
		})
	}

	if existing.AccountType != accountBot {
		return "", errHumanAccount
	}

	return key, setAPIKeyHash(ctx, conn, existing.UserID, keyHash)
}

var errBotAccount = errors.New("the username belongs to a bot account")

// IssueHumanAPIKey gives the human named username a fresh API token, registering it with a random password
// nobody knows when missing, and returns its user id and the raw token; a bot's name is refused.
func IssueHumanAPIKey(ctx context.Context, conn *database.DB, username string, bcryptCost int) (userID, key string, err error) {
	existing, err := playerByUsername(ctx, conn, username)
	if err != nil {
		return "", "", err
	}

	key, keyHash := newToken()
	if existing != nil {
		if existing.AccountType != accountHuman {
			return "", "", errBotAccount
		}

		return existing.UserID, key, setAPIKeyHash(ctx, conn, existing.UserID, keyHash)
	}

	if invalid := validateUsername(username); invalid != nil {
		return "", "", invalid
	}

	password, _ := newToken()
	passwordHash, err := hashPassword(password, bcryptCost)
	if err != nil {
		return "", "", err
	}

	userID = uuid.NewV4().String()
	return userID, key, conn.Write(ctx, func(tx *sql.Tx) error {
		return insertPlayer(ctx, tx, Player{
			UserID:       userID,
			Username:     username,
			PasswordHash: sql.NullString{String: passwordHash, Valid: true},
			AccountType:  accountHuman,
			APIKeyHash:   sql.NullString{String: keyHash, Valid: true},
		})
	})
}

var errNoAccount = errors.New("no account has this username")

// SetAdmin grants or revokes the admin flag of the account named username, failing when none has it.
func SetAdmin(ctx context.Context, conn *database.DB, username string, isAdmin bool) error {
	return conn.Write(ctx, func(tx *sql.Tx) error {
		result, err := tx.ExecContext(ctx, "UPDATE players SET is_admin = ? WHERE username = ? COLLATE NOCASE",
			isAdmin, username)
		if err != nil {
			return fmt.Errorf("set the admin flag of %s: %w", username, err)
		}

		changed, err := result.RowsAffected()
		if err != nil {
			return fmt.Errorf("set the admin flag of %s: %w", username, err)
		}

		if changed == 0 {
			return fmt.Errorf("%s: %w", username, errNoAccount)
		}

		return nil
	})
}

func newToken() (token, tokenHash string) {
	raw := make([]byte, tokenBytes)
	_, _ = rand.Read(raw)
	token = base64.RawURLEncoding.EncodeToString(raw)
	return token, hashToken(token)
}

const tokenBytes = 32

func hashToken(token string) string {
	sum := sha256.Sum256([]byte(token))
	return hex.EncodeToString(sum[:])
}

func hashPassword(password string, cost int) (string, error) {
	hashed, err := bcrypt.GenerateFromPassword([]byte(password), cost)
	if err != nil {
		return "", fmt.Errorf("hash a password: %w", err)
	}

	return string(hashed), nil
}

func passwordMatches(p *Player, password string) bool {
	return p.PasswordHash.Valid && p.PasswordHash.String != "!" && len(password) <= passwordMaxLength &&
		bcrypt.CompareHashAndPassword([]byte(p.PasswordHash.String), []byte(password)) == nil
}
