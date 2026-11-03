USE travel_desk_db;
GO

INSERT INTO tbl_audit_log (request_id, user_id, action, old_value, new_value)
SELECT 1, e.id, 'Created', NULL, 'status=Draft'
FROM tbl_employees e WHERE e.employee_code = 'EMP101';
GO

INSERT INTO tbl_audit_log (request_id, user_id, action, old_value, new_value)
SELECT 1, e.id, 'Submitted', 'status=Draft', 'status=Pending HOD'
FROM tbl_employees e WHERE e.employee_code = 'EMP101';
GO
