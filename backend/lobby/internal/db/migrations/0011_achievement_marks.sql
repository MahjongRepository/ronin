CREATE TABLE achievement_marks (
    user_id TEXT PRIMARY KEY,
    last_visit_day INTEGER NOT NULL DEFAULT 0,
    visit_days INTEGER NOT NULL DEFAULT 0,
    visit_streak INTEGER NOT NULL DEFAULT 0,
    best_visit_streak INTEGER NOT NULL DEFAULT 0,
    seen BLOB NOT NULL DEFAULT x''
) WITHOUT ROWID;

INSERT INTO achievement_marks (user_id, last_visit_day, visit_days, visit_streak, best_visit_streak)
WITH played_days AS (
    SELECT DISTINCT played_game_players.user_id, unixepoch(played_games.started_at) / 86400 AS day
    FROM played_games
    JOIN played_game_players ON played_game_players.game_id = played_games.id
    JOIN players ON players.id = played_game_players.user_id
    WHERE played_games.end_reason = 'completed' AND players.account_type = 'human'
),
days_in_runs AS (
    SELECT user_id, day, day - row_number() OVER (PARTITION BY user_id ORDER BY day) AS run
    FROM played_days
    WHERE day IS NOT NULL
),
runs AS (
    SELECT user_id, count(*) AS length, max(day) AS last_day,
           max(max(day)) OVER (PARTITION BY user_id) AS latest_day
    FROM days_in_runs
    GROUP BY user_id, run
)
SELECT user_id, latest_day, sum(length), max(length) FILTER (WHERE last_day = latest_day), max(length)
FROM runs
GROUP BY user_id;
