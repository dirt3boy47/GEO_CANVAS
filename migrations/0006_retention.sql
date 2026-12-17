-- Data reliability: nothing is deleted at once.
-- gone:  blobs a project no longer uses (or all of a project deleted for everyone), since t (ms). The daily clean-up
--        (the Worker's scheduled handler) removes them 30 days later, as long as D1 Time Travel goes back; a blob used
--        again before then is unmarked. A device's upload not yet in a saved revision is never removed under it.
-- trash: a project deleted for everyone: its last revision's manifest (or "@r2m:<key>" when kept in R2), for 30 days.
-- The Worker also creates these tables itself if missing (worker/index.js ensureSchema), so a deploy needs no manual step.
CREATE TABLE IF NOT EXISTS gone (pid TEXT NOT NULL, hash TEXT NOT NULL, t INTEGER NOT NULL, PRIMARY KEY (pid, hash));
CREATE INDEX IF NOT EXISTS gone_t ON gone (t);
CREATE TABLE IF NOT EXISTS trash (pid TEXT NOT NULL, rev INTEGER NOT NULL, t INTEGER NOT NULL, team_id TEXT, name TEXT, manifest TEXT, PRIMARY KEY (pid, rev));
