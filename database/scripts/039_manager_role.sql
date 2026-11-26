-- ==========================================================
-- 039. New role: Manager.
--
--   A Manager is an employee who can be chosen as someone's Reporting
--   Manager. Employee Master > Reporting Manager now lists ONLY users
--   with the Manager, Business Head or Main Admin role (active and
--   inactive, with their status). Change a user's role to Manager to
--   make them appear there. Same rights as Employee + Approvals inbox.
--
-- Run BEFORE deploying the backend that uses it. Safe to re-run.
-- Optional (commented out): give the Manager role to everyone who is
-- already someone's Reporting Manager today.
-- ==========================================================
USE travel_desk_db;
GO

IF EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = 'CK_tbl_employees_role')
    ALTER TABLE tbl_employees DROP CONSTRAINT CK_tbl_employees_role;
GO

ALTER TABLE tbl_employees ADD CONSTRAINT CK_tbl_employees_role
    CHECK (role IN ('Employee', 'Manager', 'HOD', 'BusinessHead', 'HRAdmin', 'MainAdmin', 'Finance'));
GO

-- UPDATE e SET role = 'Manager'
-- FROM tbl_employees e
-- WHERE e.role = 'Employee'
--   AND EXISTS (SELECT 1 FROM tbl_employees r WHERE r.reporting_manager_id = e.id AND r.id <> e.id);
-- GO
