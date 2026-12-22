-- What one visitor has done lately: wrong passwords for a name, sign-ins, new accounts and new games, to slow down
-- scripts and guessing. `who` is a hash of what was done and the visitor's address, and rows whose time is up go the
-- next time anything is counted. It takes over from login_fails, which counted wrong passwords by name alone, so a
-- stranger could lock anyone out; that table is no longer used.

CREATE TABLE tries (
  who TEXT PRIMARY KEY,
  n INTEGER NOT NULL,
  -- When the count starts afresh.
  until INTEGER NOT NULL
);
CREATE INDEX tries_until ON tries(until);
