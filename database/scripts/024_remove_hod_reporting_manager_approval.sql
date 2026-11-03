-- ==========================================================
-- 024: Remove the HOD concept.
--
-- Approval now goes to the traveler's REPORTING MANAGER (falling back
-- to their Business Head when no reporting manager is set). There is
-- no HOD role, no HOD column in use, no HOD approval stage:
--   Roles:    Employee, BusinessHead, HRAdmin, MainAdmin, Finance
--   Statuses: 'Pending HOD'  -> 'Pending Manager'
--             'HOD Approved' -> 'Manager Approved'
--   Approval level 'HOD' -> 'Manager'
--   Chains:   Domestic      Manager
--             International Manager -> BusinessHead -> TravelHead
--             High Value    Manager -> BusinessHead -> TravelHead
--
-- Run AFTER 023, before starting the new backend. Safe to re-run.
-- ==========================================================
USE travel_desk_db;
GO

-- ---------- 1. Employees ----------
-- Anyone who only had an HOD keeps an approver: the HOD becomes their
-- reporting manager. (hod_id is left in the table, unused, for history.)
UPDATE tbl_employees
SET reporting_manager_id = hod_id
WHERE reporting_manager_id IS NULL AND hod_id IS NOT NULL AND hod_id <> id;
GO
-- HOD users become normal employees. They still approve the requests of
-- everyone who reports to them — approval comes from being someone's
-- Reporting Manager, not from a role.
UPDATE tbl_employees SET role = 'Employee' WHERE role = 'HOD';
GO
IF EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = 'CK_tbl_employees_role')
    ALTER TABLE tbl_employees DROP CONSTRAINT CK_tbl_employees_role;
GO
ALTER TABLE tbl_employees ADD CONSTRAINT CK_tbl_employees_role
    CHECK (role IN ('Employee', 'BusinessHead', 'HRAdmin', 'MainAdmin', 'Finance'));
GO

-- ---------- 2. Request statuses ----------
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

-- ---------- 3. Approval log ----------
-- Old travel chains had BOTH a 'Manager' placeholder row (never acted on)
-- and the real 'HOD' row. Drop the placeholder where an HOD row exists,
-- then the HOD row becomes the Manager row.
DELETE m
FROM tbl_approval_log m
WHERE m.approval_level = 'Manager' AND m.action = 'Pending' AND m.claim_id IS NULL
  AND EXISTS (SELECT 1 FROM tbl_approval_log h WHERE h.request_id = m.request_id AND h.approval_level = 'HOD');
GO
IF EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = 'CK_approval_log_level')
    ALTER TABLE tbl_approval_log DROP CONSTRAINT CK_approval_log_level;
GO
UPDATE tbl_approval_log SET approval_level = 'Manager' WHERE approval_level = 'HOD';
GO
ALTER TABLE tbl_approval_log ADD CONSTRAINT CK_approval_log_level
    CHECK (approval_level IN ('Manager', 'BusinessHead', 'HRAdmin', 'Finance', 'TravelHead'));
GO

-- ---------- 4. Approval chains ----------
IF OBJECT_ID('tbl_approval_hierarchy_rules', 'U') IS NOT NULL
BEGIN
    UPDATE tbl_approval_hierarchy_rules
    SET approval_levels = REPLACE(REPLACE(REPLACE(approval_levels, ',HOD,', ','), ',HOD', ''), 'HOD,', '')
    WHERE approval_levels LIKE '%HOD%';
END
GO

PRINT '024 applied: HOD removed — approvals go to the Reporting Manager (then Business Head).';
GO
