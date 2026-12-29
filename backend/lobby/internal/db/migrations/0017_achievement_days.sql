DROP TABLE player_achievements;

CREATE TABLE player_achievements (
    user_id TEXT PRIMARY KEY,
    progress BLOB NOT NULL,
    days BLOB NOT NULL
) WITHOUT ROWID;

ALTER TABLE achievement_marks ADD COLUMN unlock_days BLOB NOT NULL DEFAULT x'';
