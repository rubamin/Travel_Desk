-- ==========================================
-- 08. HOTEL BUDGET POLICY TABLE
-- ==========================================
USE travel_desk_db;
GO

CREATE TABLE tbl_hotel_budget_policy (
    policy_id INT IDENTITY(1,1) PRIMARY KEY,
    grade_or_designation VARCHAR(100) NOT NULL,
    max_hotel_amount DECIMAL(10, 2) NOT NULL,
    city_tier VARCHAR(50) NOT NULL, -- e.g. Tier-1, Tier-2, Tier-3
    remarks VARCHAR(255) NULL,
    is_active BIT NOT NULL DEFAULT 1,
    created_at DATETIME DEFAULT GETDATE()
);
GO
