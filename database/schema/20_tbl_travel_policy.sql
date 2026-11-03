-- ==========================================
-- 20. TRAVEL POLICY TABLE
-- ==========================================
-- Grade/Designation + RequestType eligibility rules, checked by
-- backend/utils/policyValidation.js at request submission time.
-- ==========================================
USE travel_desk_db;
GO

CREATE TABLE tbl_travel_policy (
    policy_id INT IDENTITY(1,1) PRIMARY KEY,
    grade_or_designation VARCHAR(100) NOT NULL,
    request_type VARCHAR(30) NOT NULL, -- Car, Train, Flight-Domestic, Flight-International
    is_eligible BIT NOT NULL DEFAULT 1,
    max_amount DECIMAL(10, 2) NULL, -- NULL = no cap
    remarks NVARCHAR(255) NULL,
    is_active BIT NOT NULL DEFAULT 1,
    created_at DATETIME NOT NULL DEFAULT GETDATE(),
    CONSTRAINT CK_travel_policy_request_type CHECK (request_type IN ('Car', 'Train', 'Flight-Domestic', 'Flight-International')),
    CONSTRAINT UQ_travel_policy_grade_type UNIQUE (grade_or_designation, request_type)
);
GO
