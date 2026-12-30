CREATE TABLE IF NOT EXISTS player_ranks (
    user_id TEXT NOT NULL,
    seats INTEGER NOT NULL,
    rank TEXT NOT NULL,
    points INTEGER NOT NULL,
    lasts_in_a_row INTEGER NOT NULL,
    solo_games INTEGER NOT NULL,
    solo_places INTEGER NOT NULL,
    people_games INTEGER NOT NULL,
    people_places INTEGER NOT NULL,
    PRIMARY KEY (user_id, seats)
) WITHOUT ROWID;
