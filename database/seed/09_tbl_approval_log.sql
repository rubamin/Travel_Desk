USE travel_desk_db;
GO

-- Sample approval trail for request_id = 1 (Surat -> Mumbai, status
-- 'HR Approved' in seed/04). Shows the timeline the Request View / History
-- pages render.
INSERT INTO tbl_approval_log (request_id, approval_level, approver_user_id, action, comment)
SELECT 1, 'HOD', e.id, 'Approved', 'Approved — valid client meeting.'
FROM tbl_employees e WHERE e.employee_code = 'EMP102';
GO

INSERT INTO tbl_approval_log (request_id, approval_level, approver_user_id, action, comment)
SELECT 1, 'HRAdmin', e.id, 'Approved', 'Quotation routing confirmed, proceeding to vendor.'
FROM tbl_employees e WHERE e.employee_code = 'EMP103';
GO
