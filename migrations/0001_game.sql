CREATE TABLE settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  draft TEXT,
  revision INTEGER NOT NULL DEFAULT 0
);
INSERT INTO settings (id) VALUES (1);

CREATE TABLE rounds (
  sequence INTEGER PRIMARY KEY,
  id TEXT NOT NULL UNIQUE,
  phase TEXT NOT NULL CHECK (phase IN ('lobby', 'playing', 'ended')),
  starts_at INTEGER,
  ends_at INTEGER,
  prizes INTEGER NOT NULL,
  prompts TEXT NOT NULL
);

CREATE TABLE players (
  id TEXT PRIMARY KEY NOT NULL,
  nickname TEXT NOT NULL,
  nickname_key TEXT NOT NULL UNIQUE,
  session_hash TEXT NOT NULL UNIQUE,
  session_expires INTEGER NOT NULL
);

CREATE TABLE claims (
  round_id TEXT NOT NULL REFERENCES rounds(id),
  player_id TEXT NOT NULL REFERENCES players(id),
  prompt_id TEXT NOT NULL,
  PRIMARY KEY (round_id, player_id, prompt_id)
) WITHOUT ROWID;

CREATE TABLE host_sessions (
  session_hash TEXT PRIMARY KEY NOT NULL,
  expires_at INTEGER NOT NULL
);
