-- ==========================================================
-- 027: Booking amount on every ticket / document entry + policy check
--      when Admin / HR books WITHOUT a vendor quotation.
--
-- When no quotation was finalized for a service, Admin / HR enters the
-- booking amount (incl. GST) on each booking (journey / hotel / car).
-- The latest amount of each booking is added up per service and
-- compared with the traveler's policy limit (same caps as a quotation —
-- backend/utils/policyCaps.js computeQuoteCap). Above the limit:
--   * Admin / HR must give a reason (deviation_reason),
--   * the entry is still saved and Admin / HR can still approve it,
--   * the request type's Deviation workflow (tbl_approval_workflow)
--     approves / rejects it one step at a time.
--
--   amount                    : booking amount incl. GST (NULL = not given)
--   policy_cap                : the service's limit at the time of entry
--   deviation_status          : NULL (within policy) | Pending | Approved | Rejected
--   deviation_step_no / _level / _approver_user_id : open workflow step
--   deviation_action_by / _at / deviation_comment  : last decision
--
-- Run AFTER 026. Safe to re-run.
-- ==========================================================
USE travel_desk_db;
GO

IF COL_LENGTH('tbl_tickets', 'amount') IS NULL
    ALTER TABLE tbl_tickets ADD amount DECIMAL(12, 2) NULL;
GO
IF COL_LENGTH('tbl_tickets', 'policy_cap') IS NULL
    ALTER TABLE tbl_tickets ADD policy_cap DECIMAL(12, 2) NULL;
GO
IF COL_LENGTH('tbl_tickets', 'deviation_reason') IS NULL
    ALTER TABLE tbl_tickets ADD deviation_reason NVARCHAR(1000) NULL;
GO
IF COL_LENGTH('tbl_tickets', 'deviation_status') IS NULL
    ALTER TABLE tbl_tickets ADD deviation_status VARCHAR(20) NULL;
GO
IF COL_LENGTH('tbl_tickets', 'deviation_step_no') IS NULL
    ALTER TABLE tbl_tickets ADD deviation_step_no INT NULL;
GO
IF COL_LENGTH('tbl_tickets', 'deviation_level') IS NULL
    ALTER TABLE tbl_tickets ADD deviation_level VARCHAR(30) NULL;
GO
IF COL_LENGTH('tbl_tickets', 'deviation_approver_user_id') IS NULL
    ALTER TABLE tbl_tickets ADD deviation_approver_user_id INT NULL;
GO
IF COL_LENGTH('tbl_tickets', 'deviation_action_by') IS NULL
    ALTER TABLE tbl_tickets ADD deviation_action_by INT NULL;
GO
IF COL_LENGTH('tbl_tickets', 'deviation_action_at') IS NULL
    ALTER TABLE tbl_tickets ADD deviation_action_at DATETIME NULL;
GO
IF COL_LENGTH('tbl_tickets', 'deviation_comment') IS NULL
    ALTER TABLE tbl_tickets ADD deviation_comment NVARCHAR(1000) NULL;
GO
IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = 'CK_tickets_deviation_status')
    ALTER TABLE tbl_tickets ADD CONSTRAINT CK_tickets_deviation_status
        CHECK (deviation_status IS NULL OR deviation_status IN ('Pending', 'Approved', 'Rejected'));
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_tickets_deviation')
    CREATE INDEX IX_tickets_deviation ON tbl_tickets (deviation_status) INCLUDE (request_id, deviation_approver_user_id);
GO
