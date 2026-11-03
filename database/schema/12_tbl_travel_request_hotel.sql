-- ==========================================
-- 12. TRAVEL REQUEST HOTEL TABLE
-- ==========================================
-- One row per request, only present when "Hotel Required" was checked
-- (available for Car/Train/Domestic-Flight requests too, not just
-- Flight — hence a separate table rather than columns on the main
-- request row).
-- ==========================================
USE travel_desk_db;
GO

CREATE TABLE tbl_travel_request_hotel (
    hotel_id INT IDENTITY(1,1) PRIMARY KEY,
    request_id INT NOT NULL,
    arrival_datetime DATETIME NOT NULL,
    departure_datetime DATETIME NOT NULL,
    stay_days INT NULL,
    stay_nights INT NULL,
    remarks NVARCHAR(500) NULL,
    CONSTRAINT FK_travel_request_hotel_request FOREIGN KEY (request_id) REFERENCES tbl_travel_requests(request_id),
    CONSTRAINT UQ_travel_request_hotel_request UNIQUE (request_id)
);
GO
