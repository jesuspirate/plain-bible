-- Prayer audio moves out of the database into R2 storage (the AUDIO bucket):
-- the free plan's database stops taking anything new at 500 MB, and every
-- circle holds its own copy of each prayer shared there. A piece kept in R2
-- leaves an empty `data` here and its byte count in `size`, so the limits
-- and "is it all there" checks still work from this table alone. Pieces
-- from before stay here (size NULL) and move over a few at a time.
ALTER TABLE prayer_chunks ADD COLUMN size INTEGER;
ALTER TABLE circle_chunks ADD COLUMN size INTEGER;
