-- ==========================================================
-- Group Booking: adds tbl_travel_request_members (companions on a
-- booking_for = 'Group' request). See
-- schema/25_tbl_travel_request_members.sql for the fresh-install
-- version of the same table; this script upgrades an existing
-- database. Safe to re-run.
--
-- No change to tbl_travel_requests is needed: booking_for is a plain
-- VARCHAR(50) with no CHECK constraint, so 'Group' fits as-is, and the
-- user-selected approver is stored in the existing approver_user_id
-- column.
-- ==========================================================
USE travel_desk_db;
GO

IF NOT EXISTS (SELECT 1 FROM sys.tables WHERE name = 'tbl_travel_request_members')
BEGIN
    CREATE TABLE tbl_travel_request_members (
        member_id INT IDENTITY(1,1) PRIMARY KEY,
        request_id INT NOT NULL,
        member_number INT NOT NULL,
        member_type VARCHAR(20) NOT NULL,
        employee_id INT NULL,
        employee_code VARCHAR(50) NULL,
        member_name NVARCHAR(150) NOT NULL,
        mobile_number VARCHAR(10) NULL,
        age_years INT NULL,
        booking_name_aadhaar NVARCHAR(150) NULL,
        remarks NVARCHAR(500) NULL,
        created_at DATETIME NOT NULL DEFAULT GETDATE(),
        CONSTRAINT FK_members_request FOREIGN KEY (request_id) REFERENCES tbl_travel_requests(request_id) ON DELETE CASCADE,
        CONSTRAINT FK_members_employee FOREIGN KEY (employee_id) REFERENCES tbl_employees(id),
        CONSTRAINT CK_members_type CHECK (member_type IN ('Employee', 'Visitor')),
        CONSTRAINT UQ_members_request_number UNIQUE (request_id, member_number)
    );

    CREATE INDEX IX_members_request ON tbl_travel_request_members (request_id, member_number);
    CREATE INDEX IX_members_employee ON tbl_travel_request_members (employee_id);
END
GO
