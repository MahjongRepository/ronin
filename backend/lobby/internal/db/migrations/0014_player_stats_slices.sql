ALTER TABLE player_stats RENAME TO player_stats_unsplit;

CREATE TABLE player_stats (
    user_id TEXT NOT NULL,
    game_type TEXT NOT NULL,
    with_bots INTEGER NOT NULL,
    data TEXT NOT NULL,
    PRIMARY KEY (user_id, game_type, with_bots)
) WITHOUT ROWID;

INSERT INTO player_stats (user_id, game_type, with_bots, data)
SELECT user_id, game_type, 0, CASE WHEN yakuman IS NULL
    THEN json_array(json(counters), json(yaku))
    ELSE json_array(json(counters), json(yaku), json(yakuman))
END
FROM (
    SELECT
        user_id,
        game_type,
        json_array(
            coalesce(data ->> '$.places[0]', 0),
            coalesce(data ->> '$.places[1]', 0),
            coalesce(data ->> '$.places[2]', 0),
            coalesce(data ->> '$.places[3]', 0),
            coalesce(data ->> '$.rounds', 0),
            coalesce(data ->> '$.wins_riichi', 0),
            coalesce(data ->> '$.wins_open', 0),
            coalesce(data ->> '$.wins_dama', 0),
            coalesce(data ->> '$.deal_ins', 0),
            coalesce(data ->> '$.riichi', 0),
            coalesce(data ->> '$.called', 0),
            coalesce(data ->> '$.score_delta', 0),
            coalesce(data ->> '$.negative', 0),
            coalesce(data ->> '$.tsumo', 0),
            coalesce(data ->> '$.win_points', 0),
            coalesce(data ->> '$.win_turns', 0),
            coalesce(data ->> '$.max_dealer_repeats', 0),
            coalesce(data ->> '$.exhaustive_draws', 0),
            coalesce(data ->> '$.tenpai_at_draw', 0),
            coalesce(data ->> '$.deal_in_points', 0),
            coalesce(data ->> '$.riichi_deal_ins', 0),
            coalesce(data ->> '$.called_deal_ins', 0),
            coalesce(data ->> '$.win_limits.none', 0),
            coalesce(data ->> '$.win_limits.yakuman', 0) + coalesce(data ->> '$.win_limits.kazoe_yakuman', 0),
            coalesce(data ->> '$.win_han', 0),
            coalesce(data ->> '$.dealer_rounds', 0),
            coalesce(data ->> '$.dealer_wins', 0),
            coalesce(data ->> '$.riichi_chasing', 0),
            coalesce(data ->> '$.riichi_chased', 0),
            coalesce(data ->> '$.riichi_turns', 0),
            coalesce(data ->> '$.wins_uradora', 0),
            coalesce(data ->> '$.riichi_multi_wait', 0),
            coalesce(data ->> '$.riichi_furiten', 0)
        ) AS counters,
        coalesce(data -> '$.yaku', 'null') AS yaku,
        data -> '$.yakuman' AS yakuman
    FROM player_stats_unsplit
);

DROP TABLE player_stats_unsplit;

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
