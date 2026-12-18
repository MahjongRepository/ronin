CREATE TRIGGER played_game_players_after_delete AFTER DELETE ON played_games
BEGIN
    DELETE FROM played_game_players WHERE game_id = OLD.id;
END;
