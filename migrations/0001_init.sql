-- Accounts, sign-in sessions, and saved games. No email is kept.

CREATE TABLE users (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  -- The name in lower case: names are unique whatever their case.
  name_key TEXT NOT NULL UNIQUE,
  -- SHA-256 of the salt and the key the page derived from the password (PBKDF2, 300,000 rounds).
  pass_hash TEXT NOT NULL,
  pass_salt TEXT NOT NULL,
  created INTEGER NOT NULL
);

CREATE TABLE sessions (
  -- SHA-256 of the token the page holds.
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created INTEGER NOT NULL,
  expires INTEGER NOT NULL
);
CREATE INDEX sessions_user ON sessions(user_id);

-- Wrong passwords by name: ten in a row lock the name for 15 minutes.
CREATE TABLE login_fails (
  name_key TEXT PRIMARY KEY,
  fails INTEGER NOT NULL,
  locked_until INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE games (
  id TEXT PRIMARY KEY,
  mode TEXT NOT NULL,
  ended INTEGER NOT NULL,
  clock TEXT,              -- JSON {base, inc} in ms, or NULL for no clock
  players TEXT NOT NULL,   -- JSON, by color: {name, user?, bot?}
  result TEXT NOT NULL,    -- JSON {winners, reason}
  record TEXT NOT NULL     -- JSON: the whole game, moves and all
);

-- Which signed-in players played in which game, for their profiles.
CREATE TABLE game_players (
  game_id TEXT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  color INTEGER NOT NULL,
  ended INTEGER NOT NULL,
  PRIMARY KEY (game_id, color)
);
CREATE INDEX game_players_user ON game_players(user_id, ended DESC);
