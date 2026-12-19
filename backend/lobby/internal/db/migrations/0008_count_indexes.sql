DROP INDEX idx_played_games_started_at_id;

CREATE INDEX idx_played_games_completed
    ON played_games (started_at, id) WHERE end_reason = 'completed';

DROP INDEX idx_tournament_games_tournament_id;

CREATE INDEX idx_tournament_games_tournament_id_ended_at
    ON tournament_games (tournament_id, ended_at);
