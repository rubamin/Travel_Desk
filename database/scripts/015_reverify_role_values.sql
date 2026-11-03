-- ==========================================================
-- Migration: re-verify tbl_employees.role values against the
-- canonical RBAC role strings used by the backend
-- (backend/utils/rbac.js): Employee | HOD | BusinessHead |
-- HRAdmin | MainAdmin.
--
-- 002_normalize_roles.sql was written to fix exactly this, but was
-- never confirmed to have actually been re-run against the current
-- database, so un-normalized values (e.g. "HR Admin" with a space)
-- may still be sitting in production/QA data. This script re-runs
-- the same normalization UPDATEs (idempotent — safe to run again,
-- even if 002 already ran successfully) and then surfaces any
-- remaining bad rows so they're visible immediately.
-- ==========================================================
USE travel_desk_db;
GO

UPDATE tbl_employees SET role = 'HRAdmin'   WHERE role = 'HR Admin';
UPDATE tbl_employees SET role = 'MainAdmin' WHERE role = 'Main Admin';
GO

-- Add the CHECK constraint if 002 never got that far either.
IF NOT EXISTS (
    SELECT 1 FROM sys.check_constraints WHERE name = 'CK_tbl_employees_role'
)
BEGIN
    ALTER TABLE tbl_employees
    ADD CONSTRAINT CK_tbl_employees_role
    CHECK (role IN ('Employee', 'HOD', 'BusinessHead', 'HRAdmin', 'MainAdmin'));
END
GO

-- Anything still not one of the five canonical values (untrimmed
-- whitespace, blank, NULL, or some other un-normalized spelling) —
-- run this after the UPDATEs above to confirm the database is clean.
SELECT employee_code, employee_name, role
FROM tbl_employees
WHERE role NOT IN ('Employee', 'HOD', 'BusinessHead', 'HRAdmin', 'MainAdmin') OR role IS NULL;
GO