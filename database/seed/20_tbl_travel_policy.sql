USE travel_desk_db;
GO

INSERT INTO tbl_travel_policy (grade_or_designation, request_type, is_eligible, max_amount, remarks)
VALUES
('G3', 'Car', 1, 3000.00, 'Standard employee grade — local cab only'),
('G3', 'Train', 1, 5000.00, 'AC 3-Tier and below'),
('G3', 'Flight-Domestic', 0, NULL, 'Not eligible for domestic flights at this grade'),
('G3', 'Flight-International', 0, NULL, 'Not eligible — requires BusinessHead pre-approval as a deviation'),
('G2', 'Car', 1, 5000.00, NULL),
('G2', 'Train', 1, 8000.00, 'AC 2-Tier and below'),
('G2', 'Flight-Domestic', 1, 15000.00, 'Economy only'),
('G2', 'Flight-International', 0, NULL, 'Not eligible — requires BusinessHead pre-approval as a deviation'),
('G1', 'Car', 1, 8000.00, NULL),
('G1', 'Train', 1, 12000.00, NULL),
('G1', 'Flight-Domestic', 1, 25000.00, 'Business class permitted for flights over 4 hours'),
('G1', 'Flight-International', 1, 150000.00, NULL);
GO
