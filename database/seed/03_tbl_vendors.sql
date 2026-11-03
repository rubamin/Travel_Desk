USE travel_desk_db;
GO

-- Insert into tbl_vendors
INSERT INTO tbl_vendors (vendor_code, vendor_name, vendor_type, contact_person, email_id, mobile_number, is_active, active_start_date, active_end_date)
VALUES
('VEN001', 'SkyWings Travels', 'Flight', 'Mr. Ankit', 'support@skywings.com', '9988776655', 1, '2026-01-01', '2026-12-31'),
('VEN002', 'Express Rail & Cabs', 'Car,Train', 'Mr. Suresh', 'booking@expressrail.com', '9811223344', 1, '2026-01-01', '2026-12-31');
GO
