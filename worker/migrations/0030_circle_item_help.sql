-- A Pray for me request sent with a voice prayer is news only once its
-- audio is all there. Whether it rings loud is decided when it is listed,
-- and kept here until the last piece arrives (1 = loud, NULL = quiet).
ALTER TABLE circle_items ADD COLUMN help INTEGER;
