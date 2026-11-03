-- ==========================================================
-- Wires up the self-referencing reporting_manager_id / hod_id /
-- business_head_id columns on tbl_employees by employee_code, now that
-- every employee referenced (including the BusinessHead / MainAdmin
-- rows from 003_seed_additional_roles.sql) actually exists.
-- Safe to re-run.
-- ==========================================================
USE travel_desk_db;
GO

UPDATE e
SET reporting_manager_id = m.id
FROM tbl_employees e
INNER JOIN tbl_employees m ON m.employee_code = 'EMP102'
WHERE e.employee_code = 'EMP101';
GO

UPDATE e
SET hod_id = h.id
FROM tbl_employees e
INNER JOIN tbl_employees h ON h.employee_code = 'EMP102'
WHERE e.employee_code IN ('EMP101', 'EMP103');
GO

UPDATE e
SET business_head_id = b.id
FROM tbl_employees e
INNER JOIN tbl_employees b ON b.employee_code = 'EMP104'
WHERE e.employee_code IN ('EMP101', 'EMP102', 'EMP103');
GO

UPDATE e
SET reporting_manager_id = b.id
FROM tbl_employees e
INNER JOIN tbl_employees b ON b.employee_code = 'EMP104'
WHERE e.employee_code = 'EMP102';
GO
