-- ==========================================================
-- Adds the canonical `status` column to tbl_travel_requests (the
-- single source of truth the Dashboard/List/View pages read — legacy
-- approval_status/booking_status columns are left in place but no
-- longer written to by new code), and creates tbl_approval_log /
-- tbl_audit_log if they don't already exist. Safe to re-run.
-- ==========================================================
USE travel_desk_db;
GO

IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID('tbl_travel_requests') AND name = 'status')
BEGIN
    ALTER TABLE tbl_travel_requests ADD status VARCHAR(30) NOT NULL DEFAULT 'Draft';
END
GO

-- Backfill a reasonable status from the legacy approval_status/booking_status
-- combination for any rows that predate this column.
UPDATE tbl_travel_requests
SET status = CASE
    WHEN booking_status = 'Closed' THEN 'Closed'
    WHEN approval_status = 'Rejected' THEN 'Rejected'
    WHEN approval_status = 'Approved' AND booking_status = 'Quotation Sent' THEN 'Vendor Quotation Pending'
    WHEN approval_status = 'Approved' THEN 'HR Approved'
    WHEN approval_status = 'Pending HOD' THEN 'Pending HOD'
    ELSE 'Draft'
END
WHERE status = 'Draft'; -- only rows still at the column default, i.e. never explicitly set
GO

IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = 'CK_travel_requests_status')
BEGIN
    ALTER TABLE tbl_travel_requests
    ADD CONSTRAINT CK_travel_requests_status CHECK (status IN (
        'Draft', 'Pending HOD', 'HOD Approved', 'Pending HR', 'HR Approved',
        'Vendor Quotation Pending', 'Ticket Uploaded', 'Expense Pending',
        'Finance Approved', 'Settled', 'Closed', 'Rejected', 'Needs More Info'
    ));
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.tables WHERE name = 'tbl_approval_log')
BEGIN
    CREATE TABLE tbl_approval_log (
        log_id INT IDENTITY(1,1) PRIMARY KEY,
        request_id INT NOT NULL,
        approval_level VARCHAR(30) NOT NULL,
        approver_user_id INT NULL,
        action VARCHAR(30) NOT NULL,
        comment NVARCHAR(500) NULL,
        acted_at DATETIME NOT NULL DEFAULT GETDATE(),
        CONSTRAINT FK_approval_log_request FOREIGN KEY (request_id) REFERENCES tbl_travel_requests(request_id),
        CONSTRAINT FK_approval_log_approver FOREIGN KEY (approver_user_id) REFERENCES tbl_employees(id),
        CONSTRAINT CK_approval_log_level CHECK (approval_level IN ('Manager', 'HOD', 'BusinessHead', 'HRAdmin', 'Finance')),
        CONSTRAINT CK_approval_log_action CHECK (action IN ('Approved', 'Rejected', 'NeedsMoreInfo', 'Escalated'))
    );

    CREATE INDEX IX_approval_log_request ON tbl_approval_log (request_id, acted_at);
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.tables WHERE name = 'tbl_audit_log')
BEGIN
    CREATE TABLE tbl_audit_log (
        audit_id INT IDENTITY(1,1) PRIMARY KEY,
        request_id INT NULL,
        user_id INT NULL,
        action VARCHAR(100) NOT NULL,
        old_value NVARCHAR(MAX) NULL,
        new_value NVARCHAR(MAX) NULL,
        created_at DATETIME NOT NULL DEFAULT GETDATE(),
        CONSTRAINT FK_audit_log_request FOREIGN KEY (request_id) REFERENCES tbl_travel_requests(request_id),
        CONSTRAINT FK_audit_log_user FOREIGN KEY (user_id) REFERENCES tbl_employees(id)
    );

    CREATE INDEX IX_audit_log_request ON tbl_audit_log (request_id, created_at);
END
GO
