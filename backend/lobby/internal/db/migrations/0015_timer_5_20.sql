UPDATE tournaments SET table_settings = json_set(table_settings, '$.timer', '5+20')
WHERE json_extract(table_settings, '$.timer') = '10+20';

UPDATE tournament_games SET table_settings = json_set(table_settings, '$.timer', '5+20')
WHERE json_extract(table_settings, '$.timer') = '10+20';
