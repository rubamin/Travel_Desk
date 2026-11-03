-- ==========================================================
-- Migration: widen tbl_approval_log's CHECK constraints to support
-- the multi-stage approval chain introduced by
-- database/schema/22_tbl_approval_hierarchy_rules.sql /
-- resolveApprovalChain() (backend/utils/policyValidation.js):
--   - action now also allows 'Pending', written for every stage of
--     the resolved chain up front, at submission time.
--   - approval_level now also allows 'TravelHead', the new final
--     stage on the International / High Value routes.
-- Idempotent -- safe to run again. Only needed on a database that
-- already ran schema/09_tbl_approval_log.sql before this migration
-- existed; a fresh install picks up the widened constraints directly
-- from schema/09, which has also been updated.
-- ==========================================================
USE travel_desk_db;
GO

IF EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = 'CK_approval_log_action')
BEGIN
    ALTER TABLE tbl_approval_log DROP CONSTRAINT CK_approval_log_action;
END
GO
ALTER TABLE tbl_approval_log
ADD CONSTRAINT CK_approval_log_action
CHECK (action IN ('Pending', 'Approved', 'Rejected', 'NeedsMoreInfo', 'Escalated'));
GO

IF EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = 'CK_approval_log_level')
BEGIN
    ALTER TABLE tbl_approval_log DROP CONSTRAINT CK_approval_log_level;
END
GO
ALTER TABLE tbl_approval_log
ADD CONSTRAINT CK_approval_log_level
CHECK (approval_level IN ('Manager', 'HOD', 'BusinessHead', 'HRAdmin', 'Finance', 'TravelHead'));
GO