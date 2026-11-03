USE travel_desk_db;
GO

-- Insert into tbl_travel_requests. `status` is the canonical lifecycle
-- field the Dashboard/List/View pages read; approval_status/booking_status
-- are legacy columns kept only for backward compatibility.
INSERT INTO tbl_travel_requests (booking_for, requester_code, target_employee_code, visitor_name, visitor_mobile, trip_mode, flight_scope, trip_type, from_city, to_city, departure_datetime, arrival_datetime, profit_center, seat_preference, meal_preference, class_preference, frequent_flyer_number, train_age, booking_name_aadhaar, budget_amount, visa_required, advance_required, passport_required, hotel_required, gift_required, business_justification, status, admin_routing_location, assigned_admin)
VALUES
('Self', 'EMP101', NULL, NULL, NULL, 'Flight', 'Domestic', 'One-way', 'Surat', 'Mumbai', '2026-03-10 09:00:00', '2026-03-10 11:00:00', 'PC-SURAT-01', 'Window', 'Vegetarian', 'Economy', 'AI-987654', NULL, NULL, 8500.00, 0, 1, 0, 1, 0, 'Client meeting for smart home project implementation.', 'HR Approved', 'Surat', 'Priya Sharma'),
('On Behalf Of', 'EMP101', 'EMP102', NULL, NULL, 'Train', NULL, 'Round-trip', 'Vadodara', 'Delhi', '2026-03-15 06:00:00', '2026-03-15 18:00:00', 'PC-VAD-02', 'Lower', 'Jain', 'AC 2Tier', NULL, 35, 'Aarav Shah', 3200.00, 0, 0, 0, 0, 0, 'Annual industrial machinery vendor inspection.', 'Pending HOD', 'Vadodara', 'Priya Sharma');
GO
