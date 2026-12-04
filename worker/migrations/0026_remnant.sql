-- A Remnant: a small circle of seasoned believers that an Open door circle's
-- leader makes, to pray with them for the prayer requests that come in
-- through the door. It's an ordinary small circle (invite only, 50 people)
-- with these on its row:
--
-- `remnant_of`: the Open door circle it prays for (one Remnant each).
-- `remnant_priv`: the door's private key (which the requests are sealed to),
-- sealed with the Remnant's own circle key on the leader's device, so only
-- people in the Remnant can open the requests. The server never can.
-- `remnant_since`: when it was made. Requests sent before then were sent
-- to the leader alone, and stay that way.
ALTER TABLE circles ADD COLUMN remnant_of TEXT;
ALTER TABLE circles ADD COLUMN remnant_priv TEXT;
ALTER TABLE circles ADD COLUMN remnant_since INTEGER;
CREATE UNIQUE INDEX circles_remnant ON circles(remnant_of);

-- Who prayed for an Open door prayer request (the leader, or someone in its
-- Remnant). The one who asked sees only how many, never who.
CREATE TABLE circle_request_prayers (
  circle_id TEXT NOT NULL,
  id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  at INTEGER NOT NULL,
  PRIMARY KEY (circle_id, id, user_id)
);
