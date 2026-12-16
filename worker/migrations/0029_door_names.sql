-- A short address for an Open door circle: myquietbible.com/<name> opens it.
-- An Open door is meant to be posted anywhere, so its link's secret (`k`,
-- which unlocks the invite) is kept here for the name to hand out. Only
-- named doors' secrets are ever sent; prayer requests stay sealed to the
-- leader's key, which the server never has. One name per door. A closed door
-- keeps its name; opening it again moves the name to the new link.
CREATE TABLE IF NOT EXISTS door_names (
  name TEXT PRIMARY KEY,
  circle_id TEXT NOT NULL UNIQUE,
  k TEXT NOT NULL,
  at INTEGER NOT NULL
);
