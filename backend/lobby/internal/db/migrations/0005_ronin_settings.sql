CREATE TABLE ronin_settings (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    maintenance_mode INTEGER NOT NULL DEFAULT 0 CHECK (maintenance_mode IN (0, 1))
);

INSERT INTO ronin_settings (id) VALUES (1);
