-- 0002_audit_append_only (down): removes the triggers; the rows stay.
DROP TRIGGER trg_user_actions_no_direct_delete;
DROP TRIGGER trg_user_actions_no_update;
