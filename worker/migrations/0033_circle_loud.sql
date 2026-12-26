-- Loud Pray for me notices, by who sent them and in which circle, so the
-- limit (three in six hours) still holds when the request is deleted and
-- sent again. Rows go after six hours (worker/src/index.ts, helpOk).
CREATE TABLE circle_loud (
  circle_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  at INTEGER NOT NULL
);
CREATE INDEX circle_loud_who ON circle_loud(circle_id, user_id, at);
