-- The rooms where each signed-in player has a game on the go, so that the home page can list them on any device. Each
-- room keeps its own rows up to date (server/room.ts), and takes them away when it's cleared itself. Guests aren't here:
-- their browser knows which rooms it has a seat in.
CREATE TABLE player_rooms (
  user_id TEXT NOT NULL,
  code TEXT NOT NULL,
  PRIMARY KEY (user_id, code)
) WITHOUT ROWID;
