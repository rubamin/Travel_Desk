-- ==========================================================
-- 021: Trip dates, multiple hotels, multiple cars, optional
--      business justification, and Excel-upload support for
--      Org Master / Hotel Policy / Travel Policy / Grade Mapping.
--
-- Safe to re-run (every change is guarded). Run it on BOTH a fresh
-- install (after the schema/seed/scripts listed in 00_run_all.sql)
-- and an existing database.
-- ==========================================================
USE travel_desk_db;
GO

-- ---------- 1. Travel request: trip start / end date ----------
IF COL_LENGTH('tbl_travel_requests', 'trip_start_date') IS NULL
    ALTER TABLE tbl_travel_requests ADD trip_start_date DATE NULL;
GO
IF COL_LENGTH('tbl_travel_requests', 'trip_end_date') IS NULL
    ALTER TABLE tbl_travel_requests ADD trip_end_date DATE NULL;
GO

-- Car add-on flag (Train / Flight bookings that also need cars).
-- Lets HR Admin "Car" mappings pick up their slice of the request,
-- exactly like hotel_required does for Hotel mappings.
IF COL_LENGTH('tbl_travel_requests', 'car_required') IS NULL
    ALTER TABLE tbl_travel_requests ADD car_required BIT NOT NULL CONSTRAINT DF_travel_requests_car_required DEFAULT 0;
GO

-- Back-fill trip dates for existing rows from the first journey.
UPDATE tbl_travel_requests
SET trip_start_date = CAST(departure_datetime AS DATE),
    trip_end_date = CAST(arrival_datetime AS DATE)
WHERE trip_start_date IS NULL;
GO

-- ---------- 2. Business Justification is no longer mandatory ----------
IF EXISTS (
    SELECT 1 FROM sys.columns
    WHERE object_id = OBJECT_ID('tbl_travel_requests') AND name = 'business_justification' AND is_nullable = 0
)
    ALTER TABLE tbl_travel_requests ALTER COLUMN business_justification NVARCHAR(MAX) NULL;
GO

-- ---------- 3. Hotels: more than one per request ----------
IF EXISTS (SELECT 1 FROM sys.objects WHERE name = 'UQ_travel_request_hotel_request' AND type = 'UQ')
    ALTER TABLE tbl_travel_request_hotel DROP CONSTRAINT UQ_travel_request_hotel_request;
GO
IF COL_LENGTH('tbl_travel_request_hotel', 'hotel_number') IS NULL
    ALTER TABLE tbl_travel_request_hotel ADD hotel_number INT NOT NULL CONSTRAINT DF_travel_request_hotel_number DEFAULT 1;
GO
IF COL_LENGTH('tbl_travel_request_hotel', 'city') IS NULL
    ALTER TABLE tbl_travel_request_hotel ADD city NVARCHAR(100) NULL;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UX_travel_request_hotel_number')
    CREATE UNIQUE INDEX UX_travel_request_hotel_number ON tbl_travel_request_hotel (request_id, hotel_number);
GO

-- ---------- 4. Cars (add-on to Train / Flight bookings) ----------
-- Car-type bookings keep using tbl_travel_request_journey (one row per
-- car); this table is for cars added on top of a Train/Flight trip.
IF OBJECT_ID('tbl_travel_request_cars', 'U') IS NULL
BEGIN
    CREATE TABLE tbl_travel_request_cars (
        car_id INT IDENTITY(1,1) PRIMARY KEY,
        request_id INT NOT NULL,
        car_number INT NOT NULL,
        city NVARCHAR(100) NULL,
        pickup_address NVARCHAR(255) NOT NULL,
        drop_address NVARCHAR(255) NOT NULL,
        pickup_datetime DATETIME NOT NULL,
        remarks NVARCHAR(500) NULL,
        created_at DATETIME NOT NULL DEFAULT GETDATE(),
        CONSTRAINT FK_travel_request_cars_request FOREIGN KEY (request_id) REFERENCES tbl_travel_requests(request_id) ON DELETE CASCADE,
        CONSTRAINT UQ_travel_request_cars_number UNIQUE (request_id, car_number)
    );
END
GO

-- ---------- 5. Org Master: division + is_active ----------
IF COL_LENGTH('tbl_organization', 'division') IS NULL
    ALTER TABLE tbl_organization ADD division NVARCHAR(150) NULL;
GO

-- ---------- 6. Hotel policy: matches Annexure-HRM/23/5-A ----------
-- city_tier now holds 'A' / 'B' (Mumbai, Kolkata, Delhi, Chennai,
-- Bangalore = A, every other city = B).
-- max_hotel_amount = daily entitlement WITH overnight stay.
IF COL_LENGTH('tbl_hotel_budget_policy', 'no_overnight_amount') IS NULL
    ALTER TABLE tbl_hotel_budget_policy ADD no_overnight_amount DECIMAL(10, 2) NULL;
GO
IF COL_LENGTH('tbl_hotel_budget_policy', 'journey_allowance') IS NULL
    ALTER TABLE tbl_hotel_budget_policy ADD journey_allowance DECIMAL(10, 2) NULL;
GO
IF COL_LENGTH('tbl_hotel_budget_policy', 'at_actuals') IS NULL
    ALTER TABLE tbl_hotel_budget_policy ADD at_actuals BIT NOT NULL CONSTRAINT DF_hotel_policy_at_actuals DEFAULT 0;
GO

-- ---------- 7. Travel policy: class of travel ----------
IF COL_LENGTH('tbl_travel_policy', 'travel_class') IS NULL
    ALTER TABLE tbl_travel_policy ADD travel_class NVARCHAR(100) NULL;
GO

-- ---------- 8. Grade Mapping (Employee grade -> Policy grade) ----------
-- Employee Master stores SAP grades (e.g. "901-901"); the policy is
-- written per grade band (e.g. "Grade-VI and below"). This table joins
-- the two so Travel Policy / Hotel Policy checks find the right row.
IF OBJECT_ID('tbl_grade_policy_mapping', 'U') IS NULL
BEGIN
    CREATE TABLE tbl_grade_policy_mapping (
        mapping_id INT IDENTITY(1,1) PRIMARY KEY,
        employee_grade NVARCHAR(100) NOT NULL,
        policy_grade NVARCHAR(100) NOT NULL,
        remarks NVARCHAR(255) NULL,
        is_active BIT NOT NULL DEFAULT 1,
        created_at DATETIME NOT NULL DEFAULT GETDATE(),
        CONSTRAINT UQ_grade_policy_mapping_employee_grade UNIQUE (employee_grade)
    );
END
GO

PRINT '021 applied: trip dates, multi hotel, cars, policy masters.';
GO
