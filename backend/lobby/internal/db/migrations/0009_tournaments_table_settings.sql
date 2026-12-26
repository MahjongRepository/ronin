ALTER TABLE tournaments ADD COLUMN players_can_chat INTEGER NOT NULL DEFAULT 1;

ALTER TABLE tournaments ADD COLUMN table_settings TEXT;

ALTER TABLE tournament_games ADD COLUMN table_settings TEXT;
