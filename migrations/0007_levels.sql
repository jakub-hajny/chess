-- Levels (src/levels.ts). A player's experience from wins against other people, and the pieces and board they've picked
-- from what it has unlocked: NULL for the classic ones.
ALTER TABLE users ADD COLUMN xp INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN pieces TEXT;
ALTER TABLE users ADD COLUMN board TEXT;

-- What each winner got for which game, so that a game that's saved again, because the answer to the first try was lost,
-- isn't counted twice.
CREATE TABLE xp_gains (
  game_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  xp INTEGER NOT NULL,
  PRIMARY KEY (game_id, user_id)
) WITHOUT ROWID;
CREATE INDEX xp_gains_user ON xp_gains(user_id);

-- The games saved so far count too, by the same rule as new ones (winXp): 100 for every person beaten, shared between
-- the winners. Beaten is whoever isn't a bot or a winner, and has had five turns, or lost on the board, or was still in
-- when a partner did.
INSERT INTO xp_gains (game_id, user_id, xp)
WITH beaten AS (
  SELECT g.id AS game_id, COUNT(*) AS n
  FROM games g JOIN json_each(g.players) p
  WHERE json_extract(p.value, '$.bot') IS NULL
    AND p.key NOT IN (SELECT value FROM json_each(g.result, '$.winners'))
    AND (
      (SELECT COUNT(*) FROM json_each(g.record, '$.history') m WHERE json_extract(m.value, '$.color') = p.key) >= 5
      OR EXISTS (
        SELECT 1 FROM json_each(g.record, '$.out') o
        WHERE json_extract(o.value, '$.reason') NOT IN ('resigned', 'removed', 'timeout')
          AND (o.key = p.key
            OR (g.mode IN ('teams', 'fives') AND o.key % 2 = p.key % 2 AND json_extract(g.record, '$.out[' || p.key || ']') IS NULL))
      )
    )
  GROUP BY g.id
)
SELECT g.id, w.user_id, CAST(ROUND(100.0 * b.n / json_array_length(g.result, '$.winners')) AS INTEGER)
FROM games g
JOIN beaten b ON b.game_id = g.id
JOIN game_players w ON w.game_id = g.id AND w.color IN (SELECT value FROM json_each(g.result, '$.winners'))
JOIN users u ON u.id = w.user_id;

UPDATE users SET xp = COALESCE((SELECT SUM(xp) FROM xp_gains WHERE user_id = users.id), 0);
