-- Graduation: an Open door circle's leader invites one person from the door
-- into its Remnant. The invite is for that one person: the server hands it
-- to nobody else, and it works once.
--
-- `circle_id`: the Open door. `user_id`: the person invited. `by_user`: the
-- leader. `wrapped`: the Remnant's circle key, sealed on the leader's device
-- with the door's circle key. `name`: the invited person's name, sealed with
-- the Remnant's key, so the Remnant can see who is coming. `expires`: when it
-- ends (14 days, or at once if they tap Not now). Ended rows stay a while so
-- the leader sees "Invite ended" and can send it again.
CREATE TABLE remnant_invites (
  circle_id TEXT NOT NULL,
  remnant_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  by_user TEXT NOT NULL,
  wrapped TEXT NOT NULL,
  name TEXT NOT NULL,
  at INTEGER NOT NULL,
  expires INTEGER NOT NULL,
  PRIMARY KEY (circle_id, user_id)
);
CREATE INDEX remnant_invites_remnant ON remnant_invites(remnant_id);
