-- Notifications for signed-in players. A device's push subscription (JSON: its address at the push service, and the keys
-- to encrypt with) is kept on the session it belongs to, so signing out, changing the password on another device or
-- deleting the account ends its notifications too.
ALTER TABLE sessions ADD COLUMN push TEXT;

-- Keys the server makes for itself. `vapid` signs its notifications: a browser takes only those signed with the key it
-- subscribed with, so once made, it stays.
CREATE TABLE keys (
  name TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
