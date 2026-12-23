-- Everyone starts at 200 now, not 1200, so every rating given so far comes down by the same 1000, though none below 100,
-- the lowest there is. Elo goes only by the gaps between players, and those stay as they were. Sign-up now writes the
-- starting rating itself (START_RATING in src/engine/rating.ts), so the defaults of 1200 on these columns are no longer
-- used.

UPDATE users SET rating = MAX(100, rating - 1000), peak = peak - 1000;
UPDATE game_players SET rating = MAX(100, rating - 1000) WHERE rating IS NOT NULL;
-- A saved rated game keeps each player's rating before and after it.
UPDATE games SET players = (
  SELECT json_group_array(json_set(value, '$.rating', json_array(
    MAX(100, json_extract(value, '$.rating[0]') - 1000),
    MAX(100, json_extract(value, '$.rating[1]') - 1000)
  ))) FROM json_each(games.players)
) WHERE json_extract(players, '$[0].rating') IS NOT NULL;
