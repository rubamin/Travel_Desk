USE travel_desk_db;
GO

-- Insert into tbl_quotations
INSERT INTO tbl_quotations (request_id, vendor_code, quotation_number, from_location, to_location, travel_date, travel_type, flight_train_car_no, distance_km, amount_gst_inclusive, quote_status)
VALUES
(1, 'VEN001', 'QT-2026-001', 'Surat', 'Mumbai', '2026-03-10', 'Flight', 'AI-102', NULL, 8200.00, 'Approved'),
(2, 'VEN002', 'QT-2026-002', 'Vadodara', 'Delhi', '2026-03-15', 'Train', '12951 (Rajdhani)', NULL, 3100.00, 'Submitted');
GO
