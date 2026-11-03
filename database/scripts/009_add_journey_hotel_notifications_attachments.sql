-- ==========================================================
-- Adds `remarks` and `approver_user_id` to tbl_travel_requests, and
-- creates tbl_travel_request_journey, tbl_travel_request_hotel,
-- tbl_notifications, tbl_attachments if they don't already exist.
-- Safe to re-run.
-- ==========================================================
USE travel_desk_db;
GO

IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID('tbl_travel_requests') AND name = 'remarks')
BEGIN
    ALTER TABLE tbl_travel_requests ADD remarks NVARCHAR(500) NULL;
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID('tbl_travel_requests') AND name = 'approver_user_id')
BEGIN
    ALTER TABLE tbl_travel_requests ADD approver_user_id INT NULL;
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = 'FK_travel_requests_approver')
BEGIN
    ALTER TABLE tbl_travel_requests ADD CONSTRAINT FK_travel_requests_approver FOREIGN KEY (approver_user_id) REFERENCES tbl_employees(id);
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.tables WHERE name = 'tbl_travel_request_journey')
BEGIN
    CREATE TABLE tbl_travel_request_journey (
        journey_id INT IDENTITY(1,1) PRIMARY KEY,
        request_id INT NOT NULL,
        leg_number INT NOT NULL,
        from_city VARCHAR(100) NOT NULL,
        to_city VARCHAR(100) NOT NULL,
        pickup_address NVARCHAR(255) NULL,
        drop_address NVARCHAR(255) NULL,
        departure_datetime DATETIME NOT NULL,
        arrival_datetime DATETIME NULL,
        seat_preference VARCHAR(50) NULL,
        meal_preference VARCHAR(50) NULL,
        class_preference VARCHAR(50) NULL DEFAULT 'Economy',
        frequent_flyer_number VARCHAR(100) NULL,
        age_years INT NULL,
        booking_name_aadhaar VARCHAR(150) NULL,
        remarks NVARCHAR(500) NULL,
        CONSTRAINT FK_journey_request FOREIGN KEY (request_id) REFERENCES tbl_travel_requests(request_id),
        CONSTRAINT UQ_journey_request_leg UNIQUE (request_id, leg_number)
    );
    CREATE INDEX IX_journey_request ON tbl_travel_request_journey (request_id, leg_number);
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.tables WHERE name = 'tbl_travel_request_hotel')
BEGIN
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
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.tables WHERE name = 'tbl_notifications')
BEGIN
    CREATE TABLE tbl_notifications (
        notification_id INT IDENTITY(1,1) PRIMARY KEY,
        user_id INT NOT NULL,
        request_id INT NULL,
        message NVARCHAR(500) NOT NULL,
        channel VARCHAR(20) NOT NULL,
        is_read BIT NOT NULL DEFAULT 0,
        created_at DATETIME NOT NULL DEFAULT GETDATE(),
        CONSTRAINT FK_notifications_user FOREIGN KEY (user_id) REFERENCES tbl_employees(id),
        CONSTRAINT FK_notifications_request FOREIGN KEY (request_id) REFERENCES tbl_travel_requests(request_id),
        CONSTRAINT CK_notifications_channel CHECK (channel IN ('InApp', 'Email'))
    );
    CREATE INDEX IX_notifications_user ON tbl_notifications (user_id, is_read);
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.tables WHERE name = 'tbl_attachments')
BEGIN
    CREATE TABLE tbl_attachments (
        attachment_id INT IDENTITY(1,1) PRIMARY KEY,
        request_id INT NOT NULL,
        file_type VARCHAR(30) NOT NULL,
        file_path VARCHAR(255) NOT NULL,
        original_name VARCHAR(255) NULL,
        mime_type VARCHAR(100) NULL,
        file_size_bytes INT NULL,
        uploaded_by_user_id INT NULL,
        is_paste_screenshot BIT NOT NULL DEFAULT 0,
        uploaded_at DATETIME NOT NULL DEFAULT GETDATE(),
        CONSTRAINT FK_attachments_request FOREIGN KEY (request_id) REFERENCES tbl_travel_requests(request_id),
        CONSTRAINT FK_attachments_uploaded_by FOREIGN KEY (uploaded_by_user_id) REFERENCES tbl_employees(id),
        CONSTRAINT CK_attachments_file_type CHECK (file_type IN ('Aadhaar', 'Other'))
    );
    CREATE INDEX IX_attachments_request ON tbl_attachments (request_id);
END
GO
