CREATE TABLE players_flattened (
    id TEXT PRIMARY KEY,
    username TEXT NOT NULL,
    password_hash TEXT,
    account_type TEXT NOT NULL CHECK (account_type IN ('human', 'bot')),
    api_key_hash TEXT,
    is_admin INTEGER NOT NULL DEFAULT 0 CHECK (is_admin IN (0, 1)),
    character INTEGER
);

INSERT INTO players_flattened (id, username, password_hash, account_type, api_key_hash, is_admin, character)
SELECT id,
       username,
       nullif(json_extract(data, '$.password_hash'), '!'),
       coalesce(json_extract(data, '$.account_type'), 'human'),
       api_key_hash,
       coalesce(json_extract(data, '$.is_admin'), 0),
       json_extract(data, '$.character')
FROM players;

DROP TABLE players;

ALTER TABLE players_flattened RENAME TO players;

CREATE UNIQUE INDEX idx_players_username
    ON players (username COLLATE NOCASE);

CREATE UNIQUE INDEX idx_players_api_key_hash
    ON players (api_key_hash) WHERE api_key_hash IS NOT NULL;
