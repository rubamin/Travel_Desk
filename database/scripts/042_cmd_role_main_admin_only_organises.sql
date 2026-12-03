-- ==========================================================
-- 042. Final role list + new CMD role.
--
--   Roles (tbl_employees.role -> shown as):
--     Employee     -> Employee (user)
--     Manager      -> Reporting Manager
--     BusinessHead -> Business Head
--     CMD          -> CMD (Chairman & Managing Director)   <- NEW
--     HRAdmin      -> Admin / HR
--     MainAdmin    -> Main Admin
--     Finance      -> Finance (only while the expense module is on)
--
--   Main Admin now ONLY organises the system (masters, mappings,
--   workflows, templates, data tools). It cannot raise / draft /
--   submit travel requests or expense claims, cannot be a traveler,
--   "On Behalf Of" target, Group approver or Reporting Manager.
--   Those top-person jobs ("MD") now belong to the CMD role.
--
-- Run BEFORE deploying the backend that uses it. Safe to re-run.
-- ==========================================================
USE travel_desk_db;
GO

IF EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = 'CK_tbl_employees_role')
    ALTER TABLE tbl_employees DROP CONSTRAINT CK_tbl_employees_role;
GO

ALTER TABLE tbl_employees ADD CONSTRAINT CK_tbl_employees_role
    CHECK (role IN ('Employee', 'Manager', 'HOD', 'BusinessHead', 'CMD', 'HRAdmin', 'MainAdmin', 'Finance'));
GO

-- Check after running: employees who still have a Main Admin as their
-- Reporting Manager / Business Head. Main Admin no longer approves
-- travel — give these employees a real manager (or make the right
-- person CMD) in Employee Master.
SELECT e.employee_code, e.employee_name,
       rm.employee_name AS reporting_manager, bh.employee_name AS business_head
FROM tbl_employees e
LEFT JOIN tbl_employees rm ON rm.id = e.reporting_manager_id
LEFT JOIN tbl_employees bh ON bh.id = e.business_head_id
WHERE e.is_active = 1 AND (rm.role = 'MainAdmin' OR bh.role = 'MainAdmin');
GO

-- Optional (commented out): make a specific person the CMD.
-- UPDATE tbl_employees SET role = 'CMD' WHERE employee_code = '<CMD employee code>';
-- GO
