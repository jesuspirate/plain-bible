-- Live codes handed out, by who asked: a network address for church screens'
-- 4 digits (POST /live/screen, no account), an account for sermon codes
-- (POST /live). Both come from 9000 four-digit codes held for half an hour
-- or more, so without a limit one asker could hold them all and nobody else
-- could start a sermon or add a screen (worker/src/index.ts, liveClaimed).
CREATE TABLE live_claims (
  who TEXT NOT NULL,
  at INTEGER NOT NULL
);
CREATE INDEX live_claims_who ON live_claims(who, at);
