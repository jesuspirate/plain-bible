-- Prayer audio moves out of the database into R2 storage (the AUDIO bucket):
-- the free plan's database stops taking anything new at 500 MB, and every
-- circle holds its own copy of each prayer shared there. A piece kept in R2
-- leaves an empty `data` here and its byte count in `size`, so the limits
-- and "is it all there" checks still work from this table alone. Pieces
-- from before stay here (size NULL) and move over a few at a time.
--
-- The database was full when this was written (2026-12-03, 499.77 MB), so
-- room is made first: shares whose audio never finished arriving, over an
-- hour old. Nobody ever saw them (the feed shows only whole ones) and they
-- can't be finished any more (trying again sends a new one).
DELETE FROM circle_chunks WHERE EXISTS (
  SELECT 1 FROM circle_items i WHERE i.circle_id = circle_chunks.circle_id AND i.id = circle_chunks.item AND i.chunks > 0
    AND i.at < unixepoch() * 1000 - 3600000
    AND i.chunks > (SELECT COUNT(*) FROM circle_chunks k WHERE k.circle_id = i.circle_id AND k.item = i.id));
DELETE FROM circle_items WHERE chunks > 0 AND at < unixepoch() * 1000 - 3600000
  AND NOT EXISTS (SELECT 1 FROM circle_chunks k WHERE k.circle_id = circle_items.circle_id AND k.item = circle_items.id);
ALTER TABLE prayer_chunks ADD COLUMN size INTEGER;
ALTER TABLE circle_chunks ADD COLUMN size INTEGER;
