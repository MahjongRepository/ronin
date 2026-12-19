CREATE TABLE "players" (
    id TEXT PRIMARY KEY,
    username TEXT NOT NULL,
    password_hash TEXT,
    account_type TEXT NOT NULL CHECK (account_type IN ('human', 'bot')),
    api_key_hash TEXT,
    is_admin INTEGER NOT NULL DEFAULT 0 CHECK (is_admin IN (0, 1)),
    character INTEGER
);

CREATE VIEW registered_accounts (id) AS
SELECT id FROM players;
