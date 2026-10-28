-- 0002_audit_append_only (SR-128, DB-07, SEC-045): the audit trail of the user's actions is insert-only.
--  * UPDATE is always refused.
--  * A direct DELETE is refused while the parent event exists. When the event itself is deleted (the only way
--    rows leave the trail: "apagar projeto", see repos/delete-project.ts) the ON DELETE CASCADE finds the parent
--    row already gone and the delete goes through.
-- No new table and no flag to leave open by accident: the rule lives in the two triggers.
CREATE TRIGGER trg_user_actions_no_update
BEFORE UPDATE ON user_actions
BEGIN
  SELECT RAISE(ABORT, 'user_actions is append-only');
END;

CREATE TRIGGER trg_user_actions_no_direct_delete
BEFORE DELETE ON user_actions
WHEN EXISTS (SELECT 1 FROM events WHERE seq = OLD.seq)
BEGIN
  SELECT RAISE(ABORT, 'user_actions is append-only: delete the event (delete project), not the row');
END;
