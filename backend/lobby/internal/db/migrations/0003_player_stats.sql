CREATE TABLE IF NOT EXISTS player_stats (
    user_id TEXT NOT NULL,
    game_type TEXT NOT NULL,
    data TEXT NOT NULL,
    PRIMARY KEY (user_id, game_type)
) WITHOUT ROWID;
