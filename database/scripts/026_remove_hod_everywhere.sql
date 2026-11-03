-- ==========================================================
-- 026: No HOD anywhere — only Employees, their Reporting Manager and
--      their Business Head (plus the system roles Admin / HR, Main
--      Admin and Finance).
--
-- An older copy of 025 brought 'HOD' (and a 'Manager' role) back into
-- the role list and seeded HOD steps into the Approval Workflow. This
-- script cleans every place HOD can still be stored:
--   Roles           HOD / Manager             -> Employee
--   Workflow steps  HOD                       -> Manager (Reporting Manager)
--   Current step    HOD                       -> Manager
--   Statuses        Pending HOD / HOD Approved -> Pending Manager / Manager Approved
--   Approval log    HOD                       -> Manager
--   History         HODApproved, ...           -> ManagerApproved, ...
-- tbl_employees.hod_id is left in place (unused) so no data is lost;
-- anyone who only had an HOD got that person as Reporting Manager in 024.
--
-- Run AFTER 025, before starting the new backend. Safe to re-run.
-- ==========================================================
USE travel_desk_db;
GO

-- ---------- 1. Employees ----------
IF COL_LENGTH('tbl_employees', 'hod_id') IS NOT NULL
    EXEC('UPDATE tbl_employees SET reporting_manager_id = hod_id
          WHERE reporting_manager_id IS NULL AND hod_id IS NOT NULL AND hod_id <> id');
GO
IF EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = 'CK_tbl_employees_role')
    ALTER TABLE tbl_employees DROP CONSTRAINT CK_tbl_employees_role;
GO
-- Approving comes from BEING someone's Reporting Manager, not from a role.
UPDATE tbl_employees SET role = 'Employee' WHERE role IN ('HOD', 'Manager');
GO
ALTER TABLE tbl_employees ADD CONSTRAINT CK_tbl_employees_role
    CHECK (role IN ('Employee', 'BusinessHead', 'HRAdmin', 'MainAdmin', 'Finance'));
GO

-- ---------- 2. Approval Workflow master ----------
IF OBJECT_ID('tbl_approval_workflow', 'U') IS NOT NULL
BEGIN
    -- A chain that had both HOD and Manager would ask the same person twice.
    DELETE h
    FROM tbl_approval_workflow h
    WHERE h.approver_role = 'HOD'
      AND EXISTS (SELECT 1 FROM tbl_approval_workflow m
                  WHERE m.request_type = h.request_type AND m.stage = h.stage AND m.approver_role = 'Manager');
    UPDATE tbl_approval_workflow SET approver_role = 'Manager' WHERE approver_role = 'HOD';

    IF EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = 'CK_approval_workflow_role')
        ALTER TABLE tbl_approval_workflow DROP CONSTRAINT CK_approval_workflow_role;
    ALTER TABLE tbl_approval_workflow ADD CONSTRAINT CK_approval_workflow_role
        CHECK (approver_role IN ('HRAdmin', 'Manager', 'BusinessHead'));
END
GO

-- ---------- 3. Requests in flight ----------
IF COL_LENGTH('tbl_travel_requests', 'current_approval_level') IS NOT NULL
    EXEC('UPDATE tbl_travel_requests SET current_approval_level = ''Manager'' WHERE current_approval_level = ''HOD''');
GO
IF EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = 'CK_travel_requests_status')
    ALTER TABLE tbl_travel_requests DROP CONSTRAINT CK_travel_requests_status;
GO
UPDATE tbl_travel_requests SET status = 'Pending Manager' WHERE status = 'Pending HOD';
UPDATE tbl_travel_requests SET status = 'Manager Approved' WHERE status = 'HOD Approved';
GO
ALTER TABLE tbl_travel_requests ADD CONSTRAINT CK_travel_requests_status CHECK (status IN (
    'Draft', 'Pending Manager', 'Manager Approved', 'Pending HR', 'HR Approved',
    'Vendor Quotation Pending', 'Ticket Uploaded', 'Expense Pending',
    'Finance Approved', 'Settled', 'Closed', 'Rejected', 'Needs More Info'
));
GO
IF COL_LENGTH('tbl_quotations', 'deviation_level') IS NOT NULL
    EXEC('UPDATE tbl_quotations SET deviation_level = ''Manager'' WHERE deviation_level = ''HOD''');
GO

-- ---------- 4. Approval log + history ----------
IF EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = 'CK_approval_log_level')
    ALTER TABLE tbl_approval_log DROP CONSTRAINT CK_approval_log_level;
GO
UPDATE tbl_approval_log SET approval_level = 'Manager' WHERE approval_level = 'HOD';
GO
ALTER TABLE tbl_approval_log ADD CONSTRAINT CK_approval_log_level
    CHECK (approval_level IN ('Manager', 'BusinessHead', 'HRAdmin', 'Finance', 'TravelHead'));
GO
UPDATE tbl_audit_log SET action = 'Manager' + SUBSTRING(action, 4, 200) WHERE action LIKE 'HOD%';
GO

-- ---------- 5. Old approval hierarchy rules ----------
IF OBJECT_ID('tbl_approval_hierarchy_rules', 'U') IS NOT NULL
BEGIN
    UPDATE tbl_approval_hierarchy_rules
    SET approval_levels = REPLACE(REPLACE(REPLACE(approval_levels, ',HOD,', ','), ',HOD', ''), 'HOD,', '')
    WHERE approval_levels LIKE '%HOD%';
END
GO

PRINT '026 applied: HOD removed everywhere — Reporting Manager, Business Head and Employees only.';
GO
