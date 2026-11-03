-- ==========================================
-- 11. TRAVEL REQUEST JOURNEY (LEGS) TABLE
-- ==========================================
-- One row per leg of a trip. A One-way/Round-trip request has 1-2 rows;
-- Multi-city has as many rows as legs the user added.
-- tbl_travel_requests.from_city/to_city/departure_datetime/
-- arrival_datetime are kept as a denormalized snapshot of leg #1 so
-- existing list/summary views don't need a join for the common case.
-- ==========================================
USE travel_desk_db;
GO

CREATE TABLE tbl_travel_request_journey (
    journey_id INT IDENTITY(1,1) PRIMARY KEY,
    request_id INT NOT NULL,
    leg_number INT NOT NULL,
    from_city VARCHAR(100) NOT NULL,
    to_city VARCHAR(100) NOT NULL,
    -- Car only.
    pickup_address NVARCHAR(255) NULL,
    drop_address NVARCHAR(255) NULL,
    departure_datetime DATETIME NOT NULL,
    arrival_datetime DATETIME NULL,
    -- Train/Flight only.
    seat_preference VARCHAR(50) NULL,
    meal_preference VARCHAR(50) NULL,
    class_preference VARCHAR(50) NULL DEFAULT 'Economy',
    frequent_flyer_number VARCHAR(100) NULL, -- Flight, mandatory
    age_years INT NULL, -- Train, mandatory
    booking_name_aadhaar VARCHAR(150) NULL, -- Train, mandatory
    remarks NVARCHAR(500) NULL,
    CONSTRAINT FK_journey_request FOREIGN KEY (request_id) REFERENCES tbl_travel_requests(request_id),
    CONSTRAINT UQ_journey_request_leg UNIQUE (request_id, leg_number)
);
GO

CREATE INDEX IX_journey_request ON tbl_travel_request_journey (request_id, leg_number);
GO
