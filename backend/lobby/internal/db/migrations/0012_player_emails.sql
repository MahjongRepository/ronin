CREATE TABLE player_emails (
    user_id TEXT PRIMARY KEY,
    email TEXT NOT NULL,
    confirmed_at REAL,
    code_hash TEXT,
    code_expires_at REAL,
    code_attempts INTEGER NOT NULL DEFAULT 0
) WITHOUT ROWID;

CREATE TABLE password_resets (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    email TEXT NOT NULL,
    expires_at REAL NOT NULL
) WITHOUT ROWID;
