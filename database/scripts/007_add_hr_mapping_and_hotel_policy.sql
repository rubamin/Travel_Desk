-- ==========================================================
-- Adds flight_scope to tbl_travel_requests (needed to distinguish
-- Flight-Domestic vs Flight-International for HR Admin Service Mapping
-- routing), and creates tbl_hr_admin_service_mapping /
-- tbl_hotel_budget_policy if they don't already exist. Safe to re-run.
-- ==========================================================
USE travel_desk_db;
GO

IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID('tbl_travel_requests') AND name = 'flight_scope')
BEGIN
    ALTER TABLE tbl_travel_requests ADD flight_scope VARCHAR(20) NULL;
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = 'CK_travel_requests_flight_scope')
BEGIN
    ALTER TABLE tbl_travel_requests
    ADD CONSTRAINT CK_travel_requests_flight_scope CHECK (flight_scope IN ('Domestic', 'International') OR flight_scope IS NULL);
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.tables WHERE name = 'tbl_hr_admin_service_mapping')
BEGIN
    CREATE TABLE tbl_hr_admin_service_mapping (
        mapping_id INT IDENTITY(1,1) PRIMARY KEY,
        user_id INT NOT NULL,
        service_type VARCHAR(30) NOT NULL,
        profit_center_or_location VARCHAR(100) NOT NULL,
        is_active BIT NOT NULL DEFAULT 1,
        created_at DATETIME DEFAULT GETDATE(),
        CONSTRAINT FK_hr_mapping_user FOREIGN KEY (user_id) REFERENCES tbl_employees(id),
        CONSTRAINT CK_hr_mapping_service_type CHECK (
            service_type IN ('Car', 'Train', 'Flight-Domestic', 'Flight-International', 'Hotel')
        )
    );

    CREATE UNIQUE INDEX UX_hr_mapping_service_location_active
    ON tbl_hr_admin_service_mapping (service_type, profit_center_or_location)
    WHERE is_active = 1;
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.tables WHERE name = 'tbl_hotel_budget_policy')
BEGIN
    CREATE TABLE tbl_hotel_budget_policy (
        policy_id INT IDENTITY(1,1) PRIMARY KEY,
        grade_or_designation VARCHAR(100) NOT NULL,
        max_hotel_amount DECIMAL(10, 2) NOT NULL,
        city_tier VARCHAR(50) NOT NULL,
        remarks VARCHAR(255) NULL,
        is_active BIT NOT NULL DEFAULT 1,
        created_at DATETIME DEFAULT GETDATE()
    );
END
GO
