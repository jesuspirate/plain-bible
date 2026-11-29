-- Study pages (study mode): one row per page, sealed on the device with the
-- account's prayer key, so here it is only bytes, a page id and when it last
-- changed. A deleted page keeps its row (no data) so the deletion syncs.
CREATE TABLE study_pages (
  user_id TEXT NOT NULL,
  id TEXT NOT NULL,
  t INTEGER NOT NULL,
  data BLOB,
  size INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, id)
);
