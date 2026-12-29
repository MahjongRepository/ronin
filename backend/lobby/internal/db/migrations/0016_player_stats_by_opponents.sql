ALTER TABLE players ADD COLUMN bot_level TEXT;

UPDATE players SET bot_level = 'hard' WHERE account_type = 'bot' AND username IN (
    'ai-aldebaran', 'ai-altair', 'ai-antares', 'ai-aphrodite', 'ai-apollo', 'ai-arcturus',
    'ai-ares', 'ai-athena', 'ai-baldur', 'ai-canopus', 'ai-capella', 'ai-castor', 'ai-demeter',
    'ai-deneb', 'ai-dionysus', 'ai-fenrir', 'ai-freya', 'ai-frigg', 'ai-gaia', 'ai-hades',
    'ai-heimdall', 'ai-hera', 'ai-hermes', 'ai-hestia', 'ai-loki', 'ai-mimir', 'ai-nemesis',
    'ai-njord', 'ai-odin', 'ai-persephone', 'ai-polaris', 'ai-pollux', 'ai-poseidon', 'ai-procyon',
    'ai-prometheus', 'ai-regulus', 'ai-rigel', 'ai-sif', 'ai-sirius', 'ai-skadi', 'ai-spica',
    'ai-surtr', 'ai-thor', 'ai-tyr', 'ai-valkyrie', 'ai-vega', 'ai-ymir', 'ai-zeus'
);

UPDATE players SET bot_level = 'medium' WHERE account_type = 'bot' AND username IN (
    'ai-aivazovsky', 'ai-akhmadulina', 'ai-akhmatova', 'ai-bergholz', 'ai-borodin', 'ai-brodsky',
    'ai-bulgakov', 'ai-bunin', 'ai-chagall', 'ai-chekhov', 'ai-dostoevsky', 'ai-gippius',
    'ai-glinka', 'ai-gogol', 'ai-goncharov', 'ai-gorky', 'ai-griboyedov', 'ai-kandinsky',
    'ai-kovalevskaya', 'ai-kramskoi', 'ai-kuprin', 'ai-kustodiev', 'ai-lermontov', 'ai-leskov',
    'ai-levitan', 'ai-malevich', 'ai-mayakovsky', 'ai-mussorgsky', 'ai-nabokov', 'ai-nekrasov',
    'ai-pasternak', 'ai-platonov', 'ai-prokofiev', 'ai-pushkin', 'ai-rachmaninoff', 'ai-repin',
    'ai-rimsky', 'ai-rublev', 'ai-scriabin', 'ai-serov', 'ai-shishkin', 'ai-sholokhov',
    'ai-shostakovich', 'ai-stravinsky', 'ai-surikov', 'ai-tchaikovsky', 'ai-teffi', 'ai-tolstoy',
    'ai-tsvetaeva', 'ai-turgenev', 'ai-vasnetsov', 'ai-vrubel', 'ai-yesenin'
);

DROP VIEW registered_accounts;

CREATE VIEW registered_accounts (id, is_bot, bot_level) AS
SELECT id, account_type = 'bot', bot_level FROM players;

CREATE TABLE player_stats_by_opponents (
    user_id TEXT NOT NULL,
    game_type TEXT NOT NULL,
    opponents TEXT NOT NULL,
    data TEXT NOT NULL,
    PRIMARY KEY (user_id, game_type, opponents)
) WITHOUT ROWID;

INSERT INTO player_stats_by_opponents (user_id, game_type, opponents, data)
SELECT user_id, game_type, iif(with_bots, 'mixed', 'people'), data FROM player_stats;

DROP TABLE player_stats;

ALTER TABLE player_stats_by_opponents RENAME TO player_stats;

CREATE TABLE IF NOT EXISTS player_recent_places (
    user_id TEXT NOT NULL,
    game_type TEXT NOT NULL,
    places TEXT NOT NULL,
    PRIMARY KEY (user_id, game_type)
) WITHOUT ROWID;
