-- ==========================================================
-- Migration: normalize tbl_employees.role to the canonical RBAC role
-- strings used by the backend (backend/utils/rbac.js):
--   Employee | HOD | BusinessHead | HRAdmin | MainAdmin
-- (Vendor is never a value in this column — vendors live in
-- tbl_vendors and never get a password login, see the vendor
-- link/session token flow instead.)
-- ==========================================================
USE travel_desk_db;
GO

UPDATE tbl_employees SET role = 'HRAdmin'   WHERE role = 'HR Admin';
UPDATE tbl_employees SET role = 'MainAdmin' WHERE role = 'Main Admin';
GO

-- Add a CHECK constraint so this can't silently drift again.
IF NOT EXISTS (
    SELECT 1 FROM sys.check_constraints WHERE name = 'CK_tbl_employees_role'
)
BEGIN
    ALTER TABLE tbl_employees
    ADD CONSTRAINT CK_tbl_employees_role
    CHECK (role IN ('Employee', 'HOD', 'BusinessHead', 'HRAdmin', 'MainAdmin'));
END
GO
