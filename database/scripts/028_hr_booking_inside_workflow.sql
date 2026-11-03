-- ==========================================================
-- 028: Admin / HR books INSIDE the approval workflow
--
-- New flow (backend/utils/hrBookingStep.js, approvalController.hrDecision):
--   1. Employee submits -> Approval workflow starts (tbl_approval_workflow).
--   2. When the Admin / HR step is reached, EVERY mapped HR (one per
--      service: Train / Flight / Car / Hotel) must first BOOK their part
--      (ticket / document / remark + amount incl. GST for every booking)
--      and then press Approve. HR cannot approve before their bookings
--      are filled in.
--   3. The Admin / HR step closes only when every service's HR has
--      approved (tbl_hr_service_approvals below).
--   4. The booked amount of every service is checked against policy:
--        within policy -> the remaining Approval workflow steps continue
--        above policy  -> the remaining steps are replaced by the
--                         request type's Deviation workflow
--                         (tbl_approval_log.workflow_stage = 'Deviation')
--   5. Tickets stay hidden from the traveler until the whole workflow is
--      approved; then the request goes straight to 'Ticket Uploaded'.
--
-- Run AFTER 027. Safe to re-run.
-- ==========================================================
USE travel_desk_db;
GO

-- 1. One row per service an Admin / HR has booked + approved in the
--    current approval round (cleared on re-submit / reject / send back).
IF OBJECT_ID('tbl_hr_service_approvals', 'U') IS NULL
BEGIN
    CREATE TABLE tbl_hr_service_approvals (
        id            INT IDENTITY(1,1) PRIMARY KEY,
        request_id    INT NOT NULL,
        service_type  VARCHAR(30) NOT NULL,   -- Car / Train / Flight-Domestic / Flight-International / Hotel
        approved_by   INT NOT NULL,
        approved_at   DATETIME NOT NULL DEFAULT GETUTCDATE(),
        over_policy   BIT NOT NULL DEFAULT 0,
        booked_total  DECIMAL(12, 2) NULL,
        policy_cap    DECIMAL(12, 2) NULL,
        comment       NVARCHAR(1000) NULL,
        CONSTRAINT UQ_hr_service_approvals UNIQUE (request_id, service_type)
    );
END
GO

-- 2. Which workflow a step belongs to: 'Approval' (normal) or 'Deviation'
--    (added because the booked amount was above policy).
IF COL_LENGTH('tbl_approval_log', 'workflow_stage') IS NULL
    ALTER TABLE tbl_approval_log ADD workflow_stage VARCHAR(20) NULL;
GO

-- 3. A Deviation step nobody is set up for falls back to the Main Admin.
IF EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = 'CK_approval_log_level')
    ALTER TABLE tbl_approval_log DROP CONSTRAINT CK_approval_log_level;
GO
ALTER TABLE tbl_approval_log ADD CONSTRAINT CK_approval_log_level
    CHECK (approval_level IN ('Manager', 'BusinessHead', 'HRAdmin', 'Finance', 'TravelHead', 'MainAdmin'));
GO

-- 4. Ticket deviation decided by the request's own workflow (not by the
--    separate per-ticket deviation track): 'InWorkflow'.
IF EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = 'CK_tickets_deviation_status')
    ALTER TABLE tbl_tickets DROP CONSTRAINT CK_tickets_deviation_status;
GO
ALTER TABLE tbl_tickets ADD CONSTRAINT CK_tickets_deviation_status
    CHECK (deviation_status IS NULL OR deviation_status IN ('Pending', 'Approved', 'Rejected', 'InWorkflow'));
GO

PRINT '028 applied: Admin / HR booking inside the approval workflow.';
GO
