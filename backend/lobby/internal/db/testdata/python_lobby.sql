BEGIN TRANSACTION;
CREATE TABLE played_game_players (
    game_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    name TEXT NOT NULL
);
INSERT INTO "played_game_players" VALUES('e16642c3-cfb6-42dd-9986-89800375aa30','99abc25e-c831-4ade-a270-6e3b03e8802e','ai-fixture-bot');
INSERT INTO "played_game_players" VALUES('e16642c3-cfb6-42dd-9986-89800375aa30','897a82f3-9e4c-45b0-8241-4cff51a10e47','fixture_human');
INSERT INTO "played_game_players" VALUES('e16642c3-cfb6-42dd-9986-89800375aa30','1e0cee10-1d35-4578-b63f-f857052e035f','ai-fixture-3');
INSERT INTO "played_game_players" VALUES('e16642c3-cfb6-42dd-9986-89800375aa30','e5071897-1fd7-45b4-af97-7c513472b807','ai-fixture-2');
CREATE TABLE played_games (
    id TEXT PRIMARY KEY,
    started_at TEXT NOT NULL,
    ended_at TEXT,
    end_reason TEXT,
    data TEXT NOT NULL
);
INSERT INTO "played_games" VALUES('e16642c3-cfb6-42dd-9986-89800375aa30','2026-12-18T10:00:00.123456+00:00','2026-12-18T10:42:07.000005+00:00','completed','{"game_id":"e16642c3-cfb6-42dd-9986-89800375aa30","started_at":"2026-12-18T10:00:00.123456Z","ended_at":"2026-12-18T10:42:07.000005Z","end_reason":"completed","game_type":"hanchan","num_rounds_played":9,"standings":[{"name":"ai-fixture-bot","seat":1,"user_id":"99abc25e-c831-4ade-a270-6e3b03e8802e","score":42300,"final_score":523,"place":1},{"name":"fixture_human","seat":0,"user_id":"897a82f3-9e4c-45b0-8241-4cff51a10e47","score":28100,"final_score":81,"place":2},{"name":"ai-fixture-3","seat":3,"user_id":"1e0cee10-1d35-4578-b63f-f857052e035f","score":18600,"final_score":-214,"place":3},{"name":"ai-fixture-2","seat":2,"user_id":"e5071897-1fd7-45b4-af97-7c513472b807","score":11000,"final_score":-390,"place":4}],"final_score_unit":"tenths"}');
CREATE TABLE player_stats (
    user_id TEXT NOT NULL,
    game_type TEXT NOT NULL,
    data TEXT NOT NULL,
    PRIMARY KEY (user_id, game_type)
) WITHOUT ROWID;
CREATE TABLE players (
    id TEXT PRIMARY KEY,
    username TEXT NOT NULL,
    api_key_hash TEXT,
    data TEXT NOT NULL
);
INSERT INTO "players" VALUES('897a82f3-9e4c-45b0-8241-4cff51a10e47','fixture_human','c381c5248dd9247041cd723d2ebf0fed90f1d40c308ee82098aa3af236275060','{"user_id":"897a82f3-9e4c-45b0-8241-4cff51a10e47","username":"fixture_human","password_hash":"$2b$04$9GZ4SMgAr1LJqza0zriSAuaDLheCFN1pwPoW2xXCarpdH.cFYs04q","account_type":"human","api_key_hash":"c381c5248dd9247041cd723d2ebf0fed90f1d40c308ee82098aa3af236275060","is_admin":true,"character":1}');
INSERT INTO "players" VALUES('99abc25e-c831-4ade-a270-6e3b03e8802e','ai-fixture-bot','fd67ea5258c0db5564c156716826764aba12165ea2a990854ab4d8bcebceeab0','{"user_id":"99abc25e-c831-4ade-a270-6e3b03e8802e","username":"ai-fixture-bot","password_hash":"!","account_type":"bot","api_key_hash":"fd67ea5258c0db5564c156716826764aba12165ea2a990854ab4d8bcebceeab0","is_admin":false,"character":null}');
INSERT INTO "players" VALUES('e5071897-1fd7-45b4-af97-7c513472b807','ai-fixture-2','e83eae9083fa839eac47be2398b0e0e972f4e27ba978333b9df7f43cf7dab672','{"user_id":"e5071897-1fd7-45b4-af97-7c513472b807","username":"ai-fixture-2","password_hash":"!","account_type":"bot","api_key_hash":"e83eae9083fa839eac47be2398b0e0e972f4e27ba978333b9df7f43cf7dab672","is_admin":false,"character":null}');
INSERT INTO "players" VALUES('1e0cee10-1d35-4578-b63f-f857052e035f','ai-fixture-3','27c09c2ac5b3b0150b6166a65d854ad8a63660f3a123ca0d1a679ef649307c93','{"user_id":"1e0cee10-1d35-4578-b63f-f857052e035f","username":"ai-fixture-3","password_hash":"!","account_type":"bot","api_key_hash":"27c09c2ac5b3b0150b6166a65d854ad8a63660f3a123ca0d1a679ef649307c93","is_admin":false,"character":null}');
CREATE TABLE ronin_settings (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    maintenance_mode INTEGER NOT NULL DEFAULT 0 CHECK (maintenance_mode IN (0, 1))
);
INSERT INTO "ronin_settings" VALUES(1,1);
CREATE TABLE schema_migrations (
    name TEXT PRIMARY KEY,
    applied_at REAL NOT NULL
);
INSERT INTO "schema_migrations" VALUES('0000_initial',1797604601.5613222);
INSERT INTO "schema_migrations" VALUES('0001_tournaments_finished_at',1797604601.5613222);
INSERT INTO "schema_migrations" VALUES('0002_played_game_players',1797604601.5613222);
INSERT INTO "schema_migrations" VALUES('0003_player_stats',1797604601.5613222);
INSERT INTO "schema_migrations" VALUES('0004_played_game_players_delete',1797604601.5613222);
INSERT INTO "schema_migrations" VALUES('0005_ronin_settings',1797604601.5613222);
CREATE TABLE sessions (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    username TEXT NOT NULL,
    is_guest INTEGER NOT NULL,
    created_at REAL NOT NULL,
    expires_at REAL NOT NULL
);
INSERT INTO "sessions" VALUES('d9806014cdbe3029dc7f3d40bbc8433b828dc62a889ff2d9883584e1dcdaa23d','897a82f3-9e4c-45b0-8241-4cff51a10e47','fixture_human',0,1797604601.5760775,1800196601.5760775);
INSERT INTO "sessions" VALUES('ba20118e5384254d35e6bd87acf0f26951815c4b8652dcd7395ee242c0cf0d08','6f4d8a7c-7326-47ab-bfe7-3698a4aa747d','Nanashi-2407',1,1797604601.5763984,1798209401.5763984);
CREATE TABLE tournament_games (
    game_id TEXT PRIMARY KEY,
    tournament_id TEXT NOT NULL,
    players TEXT NOT NULL,
    created_at REAL NOT NULL,
    ended_at REAL,
    end_reason TEXT,
    result TEXT
);
INSERT INTO "tournament_games" VALUES('e16642c3-cfb6-42dd-9986-89800375aa30','29693cf2-c0a8-41e1-bd33-59777c39f4de','["fixture_human", "ai-fixture-bot", "ai-fixture-2", "ai-fixture-3"]',1797604601.5771475,1797605201.5771475,'completed','[{"name": "ai-fixture-bot", "seat": 1, "user_id": "99abc25e-c831-4ade-a270-6e3b03e8802e", "score": 42300, "final_score": 523, "place": null}, {"name": "fixture_human", "seat": 0, "user_id": "897a82f3-9e4c-45b0-8241-4cff51a10e47", "score": 28100, "final_score": 81, "place": null}, {"name": "ai-fixture-3", "seat": 3, "user_id": "1e0cee10-1d35-4578-b63f-f857052e035f", "score": 18600, "final_score": -214, "place": null}, {"name": "ai-fixture-2", "seat": 2, "user_id": "e5071897-1fd7-45b4-af97-7c513472b807", "score": 11000, "final_score": -390, "place": null}]');
CREATE TABLE tournaments (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    owner_user_id TEXT NOT NULL,
    created_at REAL NOT NULL
, finished_at REAL);
INSERT INTO "tournaments" VALUES('29693cf2-c0a8-41e1-bd33-59777c39f4de','Fixture Cup','897a82f3-9e4c-45b0-8241-4cff51a10e47',1797604601.5771475,NULL);
CREATE UNIQUE INDEX idx_players_username
    ON players (username COLLATE NOCASE);
CREATE UNIQUE INDEX idx_players_api_key_hash
    ON players (api_key_hash) WHERE api_key_hash IS NOT NULL;
CREATE INDEX idx_played_games_started_at
    ON played_games (started_at DESC);
CREATE INDEX idx_sessions_expires_at
    ON sessions (expires_at);
CREATE INDEX idx_tournaments_owner_user_id
    ON tournaments (owner_user_id);
CREATE INDEX idx_tournament_games_tournament_id
    ON tournament_games (tournament_id);
CREATE INDEX idx_played_games_started_at_id
    ON played_games (started_at, id);
CREATE INDEX idx_played_game_players_game_id
    ON played_game_players (game_id);
CREATE INDEX idx_played_game_players_user_id
    ON played_game_players (user_id, game_id);
CREATE TRIGGER played_game_players_after_insert AFTER INSERT ON played_games
BEGIN
    INSERT INTO played_game_players (game_id, user_id, name)
    SELECT NEW.id,
           coalesce(json_extract(standing.value, '$.user_id'), ''),
           coalesce(json_extract(standing.value, '$.name'), '')
    FROM json_each(CASE WHEN json_valid(NEW.data) THEN NEW.data END, '$.standings') AS standing
    WHERE standing.type = 'object';
END;
CREATE TRIGGER played_game_players_after_update AFTER UPDATE OF data ON played_games
BEGIN
    DELETE FROM played_game_players WHERE game_id = OLD.id;
    INSERT INTO played_game_players (game_id, user_id, name)
    SELECT NEW.id,
           coalesce(json_extract(standing.value, '$.user_id'), ''),
           coalesce(json_extract(standing.value, '$.name'), '')
    FROM json_each(CASE WHEN json_valid(NEW.data) THEN NEW.data END, '$.standings') AS standing
    WHERE standing.type = 'object';
END;
CREATE TRIGGER played_game_players_after_delete AFTER DELETE ON played_games
BEGIN
    DELETE FROM played_game_players WHERE game_id = OLD.id;
END;
COMMIT;
