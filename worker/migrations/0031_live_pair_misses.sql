-- Wrong church-screen digits typed by a preacher (Add a screen), by
-- network address, so the 4 digits a waiting screen shows can't be found
-- by trying them all (worker/src/index.ts, sermonOnScreen).
CREATE TABLE live_pair_misses (
  ip TEXT NOT NULL,
  at INTEGER NOT NULL
);
CREATE INDEX live_pair_misses_ip ON live_pair_misses(ip, at);
