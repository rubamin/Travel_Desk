-- ==========================================================
-- Adds sample BusinessHead and MainAdmin employees, since the original
-- seed data only covered Employee / HOD / HRAdmin. Useful for exercising
-- the "only BusinessHead/MainAdmin can book On Behalf Of" RBAC rule,
-- and for getting a working MainAdmin login for QA/UAT.
--
-- Passwords are placeholders. The MainAdmin sets a real one with
-- backend/scripts/setAdminPassword.js; other accounts get one from
-- Employee Master > "E-mail new password".
-- ==========================================================
USE travel_desk_db;
GO

IF NOT EXISTS (SELECT 1 FROM tbl_employees WHERE employee_code = 'EMP104')
BEGIN
    INSERT INTO tbl_employees (employee_code, employee_name, official_email, mobile_number, designation, grade, department, profit_center, company_code, plant_location, role, password)
    VALUES ('EMP104', 'Mr. Mehta', 'mehta.businesshead@ddcoders.com', '9900112233', 'Business Head', 'G0', 'Leadership', 'PC-SURAT-01', 'CMP001', 'Surat', 'BusinessHead', '$2a$10$SampleHashedPassword4');
END
GO

IF NOT EXISTS (SELECT 1 FROM tbl_employees WHERE employee_code = 'EMP105')
BEGIN
    INSERT INTO tbl_employees (employee_code, employee_name, official_email, mobile_number, designation, grade, department, profit_center, company_code, plant_location, role, password)
    VALUES ('EMP105', 'System Administrator', 'admin@ddcoders.com', '9900112244', 'Main Admin', 'G0', 'IT', 'PC-SURAT-01', 'CMP001', 'Surat', 'MainAdmin', '$2a$10$SampleHashedPassword5');
END
GO

-- Give EMP104 (BusinessHead) a business_head_id pointing at themself,
-- so they satisfy resolveApproverForEmployee's HOD-then-BusinessHead
-- fallback if ever needed as a traveler themselves. Not required for
-- EMP105 (MainAdmin) since MainAdmin bypasses approver checks.
UPDATE e
SET business_head_id = e.id
FROM tbl_employees e
WHERE e.employee_code = 'EMP104' AND e.business_head_id IS NULL;
GO
