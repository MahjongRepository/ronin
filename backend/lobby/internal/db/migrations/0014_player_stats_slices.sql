DROP TABLE player_stats;

CREATE TABLE player_stats (
    user_id TEXT NOT NULL,
    game_type TEXT NOT NULL,
    with_bots INTEGER NOT NULL,
    data TEXT NOT NULL,
    PRIMARY KEY (user_id, game_type, with_bots)
) WITHOUT ROWID;

CREATE TABLE tournament_player_stats (
    tournament_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    data TEXT NOT NULL,
    PRIMARY KEY (tournament_id, user_id)
) WITHOUT ROWID;

DROP VIEW registered_accounts;

CREATE VIEW registered_accounts (id, is_bot) AS
SELECT id, account_type = 'bot' FROM players;

CREATE VIEW tournament_of_game (game_id, tournament_id) AS
SELECT game_id, tournament_id FROM tournament_games;
