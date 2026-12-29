ALTER TABLE players ADD COLUMN bot_level TEXT;

DROP VIEW registered_accounts;

CREATE VIEW registered_accounts (id, is_bot, bot_level) AS
SELECT id, account_type = 'bot', bot_level FROM players;

CREATE TABLE player_stats_by_opponents (
    user_id TEXT NOT NULL,
    game_type TEXT NOT NULL,
    opponents TEXT NOT NULL,
    data TEXT NOT NULL,
    PRIMARY KEY (user_id, game_type, opponents)
) WITHOUT ROWID;

INSERT INTO player_stats_by_opponents (user_id, game_type, opponents, data)
SELECT user_id, game_type, iif(with_bots, 'mixed', 'people'), data FROM player_stats;

DROP TABLE player_stats;

ALTER TABLE player_stats_by_opponents RENAME TO player_stats;

CREATE TABLE IF NOT EXISTS player_recent_places (
    user_id TEXT NOT NULL,
    game_type TEXT NOT NULL,
    places TEXT NOT NULL,
    PRIMARY KEY (user_id, game_type)
) WITHOUT ROWID;
