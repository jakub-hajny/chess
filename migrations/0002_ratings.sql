-- Elo ratings, one for every mode. Everyone starts at 1200.

ALTER TABLE users ADD COLUMN rating INTEGER NOT NULL DEFAULT 1200;
-- The highest rating reached, counting the start.
ALTER TABLE users ADD COLUMN peak INTEGER NOT NULL DEFAULT 1200;
ALTER TABLE users ADD COLUMN rated_games INTEGER NOT NULL DEFAULT 0;
-- Rated games only. In free-for-all, sharing the win counts as a win and any other place as a loss.
ALTER TABLE users ADD COLUMN wins INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN draws INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN losses INTEGER NOT NULL DEFAULT 0;
CREATE INDEX users_rating ON users(rating DESC) WHERE rated_games > 0;

-- The player's rating after a rated game, for their rating graph; NULL for unrated games.
ALTER TABLE game_players ADD COLUMN rating INTEGER;
