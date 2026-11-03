USE travel_desk_db;
GO

-- Priya Sharma (EMP103, HRAdmin) handles Car + Train for Vadodara,
-- and Hotel for every location (wildcard 'ALL') as a fallback until
-- more specific mappings are added.
INSERT INTO tbl_hr_admin_service_mapping (user_id, service_type, profit_center_or_location)
SELECT id, 'Car', 'PC-VAD-02' FROM tbl_employees WHERE employee_code = 'EMP103';
GO

INSERT INTO tbl_hr_admin_service_mapping (user_id, service_type, profit_center_or_location)
SELECT id, 'Train', 'PC-VAD-02' FROM tbl_employees WHERE employee_code = 'EMP103';
GO

INSERT INTO tbl_hr_admin_service_mapping (user_id, service_type, profit_center_or_location)
SELECT id, 'Hotel', 'ALL' FROM tbl_employees WHERE employee_code = 'EMP103';
GO
