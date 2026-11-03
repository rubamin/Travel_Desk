-- ==========================================================
-- Closes gaps A-E on an existing database:
--   A) tbl_travel_policy + tbl_travel_requests.policy_deviation
--   B) tbl_visa_document_requests + tbl_attachments.visa_req_id / 'Visa' type
--   C) tbl_employees saved-preference columns
--   D) tbl_travel_requests.special_requirement(_amount)
--   E) tbl_tickets.reminder_sent_at
-- Safe to re-run.
-- ==========================================================
USE travel_desk_db;
GO

-- ---------- A) Travel Policy ----------
IF NOT EXISTS (SELECT 1 FROM sys.tables WHERE name = 'tbl_travel_policy')
BEGIN
    CREATE TABLE tbl_travel_policy (
        policy_id INT IDENTITY(1,1) PRIMARY KEY,
        grade_or_designation VARCHAR(100) NOT NULL,
        request_type VARCHAR(30) NOT NULL,
        is_eligible BIT NOT NULL DEFAULT 1,
        max_amount DECIMAL(10, 2) NULL,
        remarks NVARCHAR(255) NULL,
        is_active BIT NOT NULL DEFAULT 1,
        created_at DATETIME NOT NULL DEFAULT GETDATE(),
        CONSTRAINT CK_travel_policy_request_type CHECK (request_type IN ('Car', 'Train', 'Flight-Domestic', 'Flight-International')),
        CONSTRAINT UQ_travel_policy_grade_type UNIQUE (grade_or_designation, request_type)
    );
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID('tbl_travel_requests') AND name = 'policy_deviation')
BEGIN
    ALTER TABLE tbl_travel_requests ADD policy_deviation BIT NOT NULL DEFAULT 0;
END
GO

-- ---------- D) Entry form extras (bundled here since it's the same table) ----------
IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID('tbl_travel_requests') AND name = 'special_requirement')
BEGIN
    ALTER TABLE tbl_travel_requests ADD special_requirement NVARCHAR(500) NULL;
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID('tbl_travel_requests') AND name = 'special_requirement_amount')
BEGIN
    ALTER TABLE tbl_travel_requests ADD special_requirement_amount DECIMAL(10, 2) NULL;
END
GO

-- ---------- B) Visa document workflow ----------
IF NOT EXISTS (SELECT 1 FROM sys.tables WHERE name = 'tbl_visa_document_requests')
BEGIN
    CREATE TABLE tbl_visa_document_requests (
        visa_req_id INT IDENTITY(1,1) PRIMARY KEY,
        request_id INT NOT NULL,
        requested_by_user_id INT NOT NULL,
        requested_at DATETIME NOT NULL DEFAULT GETDATE(),
        status VARCHAR(20) NOT NULL DEFAULT 'Requested',
        CONSTRAINT FK_visa_requests_request FOREIGN KEY (request_id) REFERENCES tbl_travel_requests(request_id),
        CONSTRAINT FK_visa_requests_requested_by FOREIGN KEY (requested_by_user_id) REFERENCES tbl_employees(id),
        CONSTRAINT CK_visa_requests_status CHECK (status IN ('Requested', 'Submitted', 'Completed'))
    );
    CREATE INDEX IX_visa_requests_request ON tbl_visa_document_requests (request_id);
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID('tbl_attachments') AND name = 'visa_req_id')
BEGIN
    ALTER TABLE tbl_attachments ADD visa_req_id INT NULL;
    ALTER TABLE tbl_attachments ADD CONSTRAINT FK_attachments_visa_req FOREIGN KEY (visa_req_id) REFERENCES tbl_visa_document_requests(visa_req_id);
END
GO

-- Widen the file_type CHECK to allow 'Visa' (drop + recreate, since
-- SQL Server has no ALTER CHECK).
IF EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = 'CK_attachments_file_type')
BEGIN
    ALTER TABLE tbl_attachments DROP CONSTRAINT CK_attachments_file_type;
END
ALTER TABLE tbl_attachments ADD CONSTRAINT CK_attachments_file_type CHECK (file_type IN ('Aadhaar', 'Visa', 'Other'));
GO

-- ---------- C) Employee saved preferences ----------
IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID('tbl_employees') AND name = 'frequent_flyer_number')
BEGIN
    ALTER TABLE tbl_employees ADD frequent_flyer_number VARCHAR(100) NULL;
END
GO
IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID('tbl_employees') AND name = 'passport_number')
BEGIN
    ALTER TABLE tbl_employees ADD passport_number VARCHAR(50) NULL;
END
GO
IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID('tbl_employees') AND name = 'aadhaar_number')
BEGIN
    ALTER TABLE tbl_employees ADD aadhaar_number VARCHAR(20) NULL;
END
GO
IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID('tbl_employees') AND name = 'other_govt_id_type')
BEGIN
    ALTER TABLE tbl_employees ADD other_govt_id_type VARCHAR(50) NULL;
END
GO
IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID('tbl_employees') AND name = 'other_govt_id_number')
BEGIN
    ALTER TABLE tbl_employees ADD other_govt_id_number VARCHAR(50) NULL;
END
GO
IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID('tbl_employees') AND name = 'preferred_seat')
BEGIN
    ALTER TABLE tbl_employees ADD preferred_seat VARCHAR(50) NULL;
END
GO
IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID('tbl_employees') AND name = 'preferred_meal')
BEGIN
    ALTER TABLE tbl_employees ADD preferred_meal VARCHAR(50) NULL;
END
GO
IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID('tbl_employees') AND name = 'preferred_class')
BEGIN
    ALTER TABLE tbl_employees ADD preferred_class VARCHAR(50) NULL DEFAULT 'Economy';
END
GO

-- ---------- E) Flight reminder tracking ----------
IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID('tbl_tickets') AND name = 'reminder_sent_at')
BEGIN
    ALTER TABLE tbl_tickets ADD reminder_sent_at DATETIME NULL;
END
GO
