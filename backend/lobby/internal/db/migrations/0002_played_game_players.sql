CREATE INDEX idx_played_games_started_at_id
    ON played_games (started_at, id);

CREATE TABLE played_game_players (
    game_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    name TEXT NOT NULL
);

CREATE INDEX idx_played_game_players_game_id
    ON played_game_players (game_id);

CREATE INDEX idx_played_game_players_user_id
    ON played_game_players (user_id, game_id);

INSERT INTO played_game_players (game_id, user_id, name)
SELECT played_games.id,
       coalesce(json_extract(standing.value, '$.user_id'), ''),
       coalesce(json_extract(standing.value, '$.name'), '')
FROM played_games,
     json_each(CASE WHEN json_valid(played_games.data) THEN played_games.data END, '$.standings') AS standing
WHERE standing.type = 'object';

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
