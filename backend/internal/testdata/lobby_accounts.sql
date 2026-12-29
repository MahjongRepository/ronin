CREATE TABLE "players" (
    id TEXT PRIMARY KEY,
    username TEXT NOT NULL,
    password_hash TEXT,
    account_type TEXT NOT NULL CHECK (account_type IN ('human', 'bot')),
    api_key_hash TEXT,
    is_admin INTEGER NOT NULL DEFAULT 0 CHECK (is_admin IN (0, 1)),
    character INTEGER
, bot_level TEXT);

CREATE TABLE tournament_games (
    game_id TEXT PRIMARY KEY,
    tournament_id TEXT NOT NULL,
    players TEXT NOT NULL,
    created_at REAL NOT NULL,
    ended_at REAL,
    end_reason TEXT,
    result TEXT
, table_settings TEXT);

CREATE TABLE tournament_player_stats (
    tournament_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    data TEXT NOT NULL,
    PRIMARY KEY (tournament_id, user_id)
) WITHOUT ROWID;

CREATE VIEW registered_accounts (id, is_bot, bot_level) AS
SELECT id, account_type = 'bot', bot_level FROM players;

CREATE VIEW tournament_of_game (game_id, tournament_id) AS
SELECT game_id, tournament_id FROM tournament_games;
