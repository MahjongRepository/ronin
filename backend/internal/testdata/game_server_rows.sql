CREATE TABLE played_games (
    id TEXT PRIMARY KEY,
    started_at TEXT NOT NULL,
    ended_at TEXT,
    end_reason TEXT,
    data TEXT NOT NULL
);
CREATE INDEX idx_played_games_started_at
    ON played_games (started_at DESC);
CREATE TABLE player_stats (
    user_id TEXT NOT NULL,
    game_type TEXT NOT NULL,
    opponents TEXT NOT NULL,
    data TEXT NOT NULL,
    PRIMARY KEY (user_id, game_type, opponents)
) WITHOUT ROWID;
CREATE TABLE player_recent_places (
    user_id TEXT NOT NULL,
    game_type TEXT NOT NULL,
    places TEXT NOT NULL,
    PRIMARY KEY (user_id, game_type)
) WITHOUT ROWID;
CREATE TABLE player_achievements (
    user_id TEXT PRIMARY KEY,
    progress BLOB NOT NULL,
    days BLOB NOT NULL
) WITHOUT ROWID;
CREATE TABLE player_ranks (
    user_id TEXT NOT NULL,
    seats INTEGER NOT NULL,
    rank TEXT NOT NULL,
    total INTEGER NOT NULL,
    lasts_in_a_row INTEGER NOT NULL,
    solo_games INTEGER NOT NULL,
    solo_places INTEGER NOT NULL,
    people_games INTEGER NOT NULL,
    people_places INTEGER NOT NULL,
    PRIMARY KEY (user_id, seats)
) WITHOUT ROWID;
INSERT INTO played_games (id, started_at, ended_at, end_reason, data) VALUES ('game-abandoned', '2026-11-19T10:00:00+00:00', '2026-11-19T10:00:00+00:00', 'abandoned', '{"game_id":"game-abandoned","started_at":"2026-11-19T10:00:00Z","ended_at":"2026-11-19T10:00:00Z","end_reason":"abandoned","game_type":"hanchan","num_rounds_played":null,"standings":[{"name":"alice","seat":0,"user_id":"5f0c2d1e-8b7a-4c3d-9e2f-1a0b3c4d5e6f","score":null,"final_score":null},{"name":"Tsumogiri 1","seat":1,"user_id":"","score":null,"final_score":null},{"name":"Алиса <&>","seat":2,"user_id":"0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d","score":null,"final_score":null},{"name":"Tsumogiri 2","seat":3,"user_id":"","score":null,"final_score":null}],"final_score_unit":"tenths"}');
INSERT INTO played_games (id, started_at, ended_at, end_reason, data) VALUES ('game-completed', '2026-11-19T10:00:00.123456+00:00', '2026-11-19T10:42:07.000005+00:00', 'completed', '{"game_id":"game-completed","started_at":"2026-11-19T10:00:00.123456Z","ended_at":"2026-11-19T10:42:07.000005Z","end_reason":"completed","game_type":"hanchan","num_rounds_played":9,"standings":[{"name":"Алиса <&>","seat":2,"user_id":"0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d","score":42300,"final_score":523,"place":1},{"name":"alice","seat":0,"user_id":"5f0c2d1e-8b7a-4c3d-9e2f-1a0b3c4d5e6f","score":28100,"final_score":81,"place":2},{"name":"Tsumogiri 2","seat":3,"user_id":"","score":18600,"final_score":-214,"place":3},{"name":"Tsumogiri 1","seat":1,"user_id":"","score":11000,"final_score":-390,"place":4}],"final_score_unit":"tenths"}');
INSERT INTO played_games (id, started_at, ended_at, end_reason, data) VALUES ('game-failed', '2026-11-19T10:00:00.123456+00:00', '2026-11-19T10:42:07.000005+00:00', 'error', '{"game_id":"game-failed","started_at":"2026-11-19T10:00:00.123456Z","ended_at":"2026-11-19T10:42:07.000005Z","end_reason":"error","game_type":"hanchan","num_rounds_played":null,"standings":[{"name":"alice","seat":0,"user_id":"5f0c2d1e-8b7a-4c3d-9e2f-1a0b3c4d5e6f","score":null,"final_score":null},{"name":"Tsumogiri 1","seat":1,"user_id":"","score":null,"final_score":null},{"name":"Алиса <&>","seat":2,"user_id":"0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d","score":null,"final_score":null},{"name":"Tsumogiri 2","seat":3,"user_id":"","score":null,"final_score":null}],"final_score_unit":"tenths"}');
INSERT INTO played_games (id, started_at, ended_at, end_reason, data) VALUES ('game-ranked', '2026-11-19T10:00:00.123456+00:00', '2026-11-19T10:42:07.000005+00:00', 'completed', '{"game_id":"game-ranked","started_at":"2026-11-19T10:00:00.123456Z","ended_at":"2026-11-19T10:42:07.000005Z","end_reason":"completed","game_type":"hanchan","timer":{"turbo":false,"turn_seconds":5,"max_bank_seconds":20},"ranked":true,"bot_binary_hash":"0123456789ab","num_rounds_played":9,"standings":[{"name":"Алиса <&>","seat":2,"user_id":"0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d","score":42300,"final_score":523,"place":1,"stand_in":"left"},{"name":"alice","seat":0,"user_id":"5f0c2d1e-8b7a-4c3d-9e2f-1a0b3c4d5e6f","score":28100,"final_score":81,"place":2,"rank":{"before":"2k","total_before":0,"after":"1k","total_after":100}},{"name":"ai-medium-1","seat":3,"user_id":"","score":18600,"final_score":-214,"place":3},{"name":"ai-easy-1","seat":1,"user_id":"","score":11000,"final_score":-390,"place":4}],"final_score_unit":"tenths"}');
INSERT INTO played_games (id, started_at, ended_at, end_reason, data) VALUES ('game-sanma', '2026-11-19T10:00:00.123456+00:00', '2026-11-19T10:42:07.000005+00:00', 'completed', '{"game_id":"game-sanma","started_at":"2026-11-19T10:00:00.123456Z","ended_at":"2026-11-19T10:42:07.000005Z","end_reason":"completed","game_type":"sanma_hanchan","timer":{"turbo":true,"turn_seconds":2,"max_bank_seconds":5},"num_rounds_played":7,"standings":[{"name":"alice","seat":0,"user_id":"5f0c2d1e-8b7a-4c3d-9e2f-1a0b3c4d5e6f","score":52300,"final_score":473,"place":1},{"name":"Алиса <&>","seat":2,"user_id":"0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d","score":34700,"final_score":-53,"place":2},{"name":"Tsumogiri 1","seat":1,"user_id":"","score":18000,"final_score":-420,"place":3}],"final_score_unit":"tenths"}');
INSERT INTO played_games (id, started_at, ended_at, end_reason, data) VALUES ('game-started', '2026-11-19T10:00:00.123456+00:00', NULL, NULL, '{"game_id":"game-started","started_at":"2026-11-19T10:00:00.123456Z","ended_at":null,"end_reason":null,"game_type":"hanchan","num_rounds_played":null,"standings":[{"name":"alice","seat":0,"user_id":"5f0c2d1e-8b7a-4c3d-9e2f-1a0b3c4d5e6f","score":null,"final_score":null},{"name":"Tsumogiri 1","seat":1,"user_id":"","score":null,"final_score":null},{"name":"Алиса <&>","seat":2,"user_id":"0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d","score":null,"final_score":null},{"name":"Tsumogiri 2","seat":3,"user_id":"","score":null,"final_score":null}],"final_score_unit":"tenths"}');
INSERT INTO player_stats (user_id, game_type, opponents, data) VALUES ('5f0c2d1e-8b7a-4c3d-9e2f-1a0b3c4d5e6f', 'hanchan', 'mixed', '[[0,1,0,0,9,1,0,0,0,2,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0],{"1":1}]');
INSERT INTO player_stats (user_id, game_type, opponents, data) VALUES ('5f0c2d1e-8b7a-4c3d-9e2f-1a0b3c4d5e6f', 'sanma_hanchan', 'mixed', '[[1,0,0,0,7,0,0,1,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,2,0,0,0,0,0,0,0,0,0],{"100":1,"123":2},[{"game_id":"game-sanma","seat":0,"round":5,"yaku":[100]},{"game_id":"game-sanma","seat":0,"round":6}]]');
INSERT INTO player_recent_places (user_id, game_type, places) VALUES ('5f0c2d1e-8b7a-4c3d-9e2f-1a0b3c4d5e6f', 'hanchan', 'r');
INSERT INTO player_recent_places (user_id, game_type, places) VALUES ('5f0c2d1e-8b7a-4c3d-9e2f-1a0b3c4d5e6f', 'sanma_hanchan', 'q');
INSERT INTO player_achievements (user_id, progress, days) VALUES ('5f0c2d1e-8b7a-4c3d-9e2f-1a0b3c4d5e6f', X'000101000101000A01000E01003001010101', X'8C470113');
INSERT INTO player_ranks (user_id, seats, rank, total, lasts_in_a_row, solo_games, solo_places, people_games, people_places) VALUES ('5f0c2d1e-8b7a-4c3d-9e2f-1a0b3c4d5e6f', 4, '1k', 100, 0, 0, 0, 1, 2);
