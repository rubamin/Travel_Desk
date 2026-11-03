USE travel_desk_db;
GO

-- Insert into tbl_employees.
-- reporting_manager_id / hod_id / business_head_id are left NULL here
-- and wired up by employee_code in
-- database/scripts/004_link_employee_managers.sql, once every employee
-- (including the BusinessHead/MainAdmin rows added in 003) exists and
-- has a real id to point at.
INSERT INTO tbl_employees (employee_code, employee_name, official_email, mobile_number, designation, grade, department, profit_center, company_code, plant_location, role, password)
VALUES
('EMP101', 'Dhvani Patel', 'dhvanidr1204@gmail.com', '7016572731', 'Software Engineer', 'G3', 'IT', 'PC-SURAT-01', 'CMP001', 'Surat', 'Employee', '$2a$10$SampleHashedPassword1'),
('EMP102', 'Aarav Shah', 'aarav.shah@ddcoders.com', '9876543210', 'HOD', 'G1', 'IT', 'PC-SURAT-01', 'CMP001', 'Surat', 'HOD', '$2a$10$SampleHashedPassword2'),
('EMP103', 'Priya Sharma', 'priya.sharma@ddcoders.com', '9123456789', 'HR Admin', 'G2', 'Human Resources', 'PC-VAD-02', 'CMP001', 'Vadodara', 'HRAdmin', '$2a$10$SampleHashedPassword3');
GO
