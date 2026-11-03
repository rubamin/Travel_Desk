-- ==========================================================================
-- 025: 4-digit Profit Center, dynamic Approval Workflow,
--      policy-deviation approvers per request type.
--
-- Safe to re-run (every change is guarded). Run it AFTER 023 and BEFORE
-- deploying the new backend build — the backend reads the new columns.
-- ==========================================================================
USE travel_desk_db;
GO

-- --------------------------------------------------------------------------
-- 1. Profit Center = first 4 digits only ("1009A1005-IT" -> "1009").
--    Only values that START with 4 digits are touched; anything else is
--    left as it is (listed by the check query at the end of this file).
-- --------------------------------------------------------------------------

-- 1a. Org Master: shorten, then drop rows that became exact duplicates
--     (same company + profit center + location + department).
UPDATE tbl_organization
SET profit_center = LEFT(LTRIM(profit_center), 4)
WHERE LTRIM(profit_center) LIKE '[0-9][0-9][0-9][0-9]%' AND LEN(LTRIM(RTRIM(profit_center))) > 4;
GO
;WITH d AS (
    SELECT id, ROW_NUMBER() OVER (
        PARTITION BY company_code, profit_center, plant_location, department ORDER BY id) AS rn
    FROM tbl_organization
)
DELETE FROM d WHERE rn > 1;
GO

-- 1b. Employees and travel requests.
UPDATE tbl_employees
SET profit_center = LEFT(LTRIM(profit_center), 4)
WHERE LTRIM(profit_center) LIKE '[0-9][0-9][0-9][0-9]%' AND LEN(LTRIM(RTRIM(profit_center))) > 4;
GO
UPDATE tbl_travel_requests
SET profit_center = LEFT(LTRIM(profit_center), 4)
WHERE LTRIM(profit_center) LIKE '[0-9][0-9][0-9][0-9]%' AND LEN(LTRIM(RTRIM(profit_center))) > 4;
GO

-- 1c. Admin / HR mapping. Only one ACTIVE owner per (service, profit
--     center) is allowed, so when two old long codes collapse into the
--     same 4 digits, the older mapping stays active and the rest are
--     deactivated before the update.
;WITH m AS (
    SELECT mapping_id, ROW_NUMBER() OVER (
        PARTITION BY service_type,
                     CASE WHEN LTRIM(profit_center_or_location) LIKE '[0-9][0-9][0-9][0-9]%'
                          THEN LEFT(LTRIM(profit_center_or_location), 4)
                          ELSE profit_center_or_location END
        ORDER BY mapping_id) AS rn
    FROM tbl_hr_admin_service_mapping
    WHERE is_active = 1
)
UPDATE t SET is_active = 0
FROM tbl_hr_admin_service_mapping t
INNER JOIN m ON m.mapping_id = t.mapping_id
WHERE m.rn > 1;
GO
-- (the unique index only covers active rows, so inactive ones can't clash)
UPDATE tbl_hr_admin_service_mapping
SET profit_center_or_location = LEFT(LTRIM(profit_center_or_location), 4)
WHERE LTRIM(profit_center_or_location) LIKE '[0-9][0-9][0-9][0-9]%' AND LEN(LTRIM(RTRIM(profit_center_or_location))) > 4;
GO

-- --------------------------------------------------------------------------
-- 2. Roles. There is no HOD and no separate "Manager" role: whoever is
--    an employee's Reporting Manager approves for them (see 024 / 026).
--    Admin / HR = 'HRAdmin', Main Admin and Finance stay as system roles.
-- --------------------------------------------------------------------------
IF EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = 'CK_tbl_employees_role')
    ALTER TABLE tbl_employees DROP CONSTRAINT CK_tbl_employees_role;
GO
UPDATE tbl_employees SET role = 'Employee' WHERE role IN ('HOD', 'Manager');
GO
ALTER TABLE tbl_employees ADD CONSTRAINT CK_tbl_employees_role
    CHECK (role IN ('Employee', 'BusinessHead', 'HRAdmin', 'MainAdmin', 'Finance'));
GO

-- --------------------------------------------------------------------------
-- 3. Approval Workflow master — one ordered list of approvers per
--    request type, for two stages:
--      'Approval'  : before booking (request goes step by step)
--      'Deviation' : when Admin / HR enters a booking amount above the
--                    travel / hotel policy limit
--    approver_role uses the same codes as tbl_approval_log.approval_level.
-- --------------------------------------------------------------------------
IF OBJECT_ID('tbl_approval_workflow', 'U') IS NULL
BEGIN
    CREATE TABLE tbl_approval_workflow (
        workflow_step_id INT IDENTITY(1,1) PRIMARY KEY,
        request_type VARCHAR(30) NOT NULL,      -- Car | Train | Flight-Domestic | Flight-International
        stage VARCHAR(20) NOT NULL,             -- Approval | Deviation
        step_order INT NOT NULL,
        approver_role VARCHAR(30) NOT NULL,     -- HRAdmin | Manager (Reporting Manager) | BusinessHead
        updated_by INT NULL,
        updated_at DATETIME NOT NULL DEFAULT GETUTCDATE(),
        CONSTRAINT CK_approval_workflow_type CHECK (request_type IN ('Car', 'Train', 'Flight-Domestic', 'Flight-International')),
        CONSTRAINT CK_approval_workflow_stage CHECK (stage IN ('Approval', 'Deviation')),
        CONSTRAINT CK_approval_workflow_role CHECK (approver_role IN ('HRAdmin', 'Manager', 'BusinessHead')),
        CONSTRAINT UQ_approval_workflow_step UNIQUE (request_type, stage, step_order)
    );
END
GO

-- Default = how the app behaved before this change: Reporting Manager -> Admin / HR,
-- and an above-policy amount goes to the Business Head.
IF NOT EXISTS (SELECT 1 FROM tbl_approval_workflow)
BEGIN
    INSERT INTO tbl_approval_workflow (request_type, stage, step_order, approver_role) VALUES
    ('Car', 'Approval', 1, 'Manager'), ('Car', 'Approval', 2, 'HRAdmin'), ('Car', 'Deviation', 1, 'BusinessHead'),
    ('Train', 'Approval', 1, 'Manager'), ('Train', 'Approval', 2, 'HRAdmin'), ('Train', 'Deviation', 1, 'BusinessHead'),
    ('Flight-Domestic', 'Approval', 1, 'Manager'), ('Flight-Domestic', 'Approval', 2, 'HRAdmin'), ('Flight-Domestic', 'Deviation', 1, 'BusinessHead'),
    ('Flight-International', 'Approval', 1, 'Manager'), ('Flight-International', 'Approval', 2, 'HRAdmin'), ('Flight-International', 'Deviation', 1, 'BusinessHead');
END
GO

-- --------------------------------------------------------------------------
-- 4. Travel request: where it is in its workflow.
-- --------------------------------------------------------------------------
IF COL_LENGTH('tbl_travel_requests', 'current_approval_level') IS NULL
    ALTER TABLE tbl_travel_requests ADD current_approval_level VARCHAR(30) NULL;
GO
IF COL_LENGTH('tbl_travel_requests', 'current_step_since') IS NULL
    ALTER TABLE tbl_travel_requests ADD current_step_since DATETIME NULL;
GO
-- Group Booking: the approver the requester picked (approver_user_id
-- now moves from step to step, so the pick is kept here).
IF COL_LENGTH('tbl_travel_requests', 'group_approver_user_id') IS NULL
    ALTER TABLE tbl_travel_requests ADD group_approver_user_id INT NULL;
GO
UPDATE tbl_travel_requests
SET group_approver_user_id = approver_user_id
WHERE booking_for = 'Group' AND group_approver_user_id IS NULL;
GO
UPDATE tbl_travel_requests
SET current_approval_level = CASE status WHEN 'Pending Manager' THEN 'Manager' WHEN 'Pending HR' THEN 'HRAdmin' END,
    current_step_since = COALESCE(current_step_since, GETUTCDATE())
WHERE status IN ('Pending Manager', 'Pending HR') AND current_approval_level IS NULL;
GO

-- --------------------------------------------------------------------------
-- 5. Quotation: step-by-step policy-deviation approval.
-- --------------------------------------------------------------------------
IF COL_LENGTH('tbl_quotations', 'deviation_step_no') IS NULL
    ALTER TABLE tbl_quotations ADD deviation_step_no INT NULL;
GO
IF COL_LENGTH('tbl_quotations', 'deviation_level') IS NULL
    ALTER TABLE tbl_quotations ADD deviation_level VARCHAR(30) NULL;
GO
IF COL_LENGTH('tbl_quotations', 'deviation_approver_user_id') IS NULL
    ALTER TABLE tbl_quotations ADD deviation_approver_user_id INT NULL;
GO
-- Quotes already waiting on a Business Head keep going to that person.
UPDATE q SET q.deviation_step_no = 1, q.deviation_level = 'BusinessHead', q.deviation_approver_user_id = e.business_head_id
FROM tbl_quotations q
INNER JOIN tbl_travel_requests tr ON tr.request_id = q.request_id
INNER JOIN tbl_employees e ON e.employee_code = COALESCE(tr.target_employee_code, tr.requester_code)
WHERE q.quote_status = 'Pending BH Approval' AND q.deviation_level IS NULL;
GO

-- --------------------------------------------------------------------------
-- 6. Approval log: a step whose approver is not set up (e.g. no Manager
--    in Employee Master) is recorded as 'Skipped' instead of blocking.
-- --------------------------------------------------------------------------
IF EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = 'CK_approval_log_action')
    ALTER TABLE tbl_approval_log DROP CONSTRAINT CK_approval_log_action;
GO
ALTER TABLE tbl_approval_log ADD CONSTRAINT CK_approval_log_action
    CHECK (action IN ('Pending', 'Approved', 'Rejected', 'NeedsMoreInfo', 'Escalated', 'Skipped'));
GO

PRINT '025 applied: 4-digit profit center, approval workflow.';
GO

-- Check: profit centers that do NOT start with 4 digits (fix these by hand).
SELECT 'tbl_organization' AS table_name, profit_center AS value FROM tbl_organization WHERE profit_center NOT LIKE '[0-9][0-9][0-9][0-9]'
UNION ALL
SELECT 'tbl_employees', profit_center FROM tbl_employees WHERE profit_center NOT LIKE '[0-9][0-9][0-9][0-9]'
UNION ALL
SELECT 'tbl_hr_admin_service_mapping', profit_center_or_location FROM tbl_hr_admin_service_mapping
WHERE is_active = 1 AND profit_center_or_location <> 'ALL' AND profit_center_or_location NOT LIKE '[0-9][0-9][0-9][0-9]';
GO
