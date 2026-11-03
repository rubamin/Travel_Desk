USE travel_desk_db;
GO

INSERT INTO tbl_hotel_budget_policy (grade_or_designation, max_hotel_amount, city_tier, remarks)
VALUES
('G1', 8000.00, 'Tier-1', 'Business Head / senior grades — metro cities'),
('G2', 6000.00, 'Tier-1', 'HOD / HR Admin grade — metro cities'),
('G3', 4000.00, 'Tier-2', 'Standard employee grade — non-metro cities');
GO
