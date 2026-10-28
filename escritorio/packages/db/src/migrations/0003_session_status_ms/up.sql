-- 0003_session_status_ms (SEC-046 follow-up): when the status of the session was last set by a source that may
-- confirm state (sdk, app). Hosted sessions compare a new status event with THIS column and not with
-- `last_event_ms`, which any source can push into the future. NULL = never set by a trusted source.
-- ADD COLUMN with NULL default: instant, no table rewrite.
ALTER TABLE sessions ADD COLUMN status_ms INTEGER;
