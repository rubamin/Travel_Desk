-- ==========================================================
-- Upgrades an existing tbl_quotations (HR-entered flag, timestamps,
-- canonical status default/constraint, nullable amount) and creates
-- tbl_tickets if it doesn't already exist. Safe to re-run.
-- ==========================================================
USE travel_desk_db;
GO

IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID('tbl_quotations') AND name = 'is_hr_entered')
BEGIN
    ALTER TABLE tbl_quotations ADD is_hr_entered BIT NOT NULL DEFAULT 0;
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID('tbl_quotations') AND name = 'entered_by_user_id')
BEGIN
    ALTER TABLE tbl_quotations ADD entered_by_user_id INT NULL;
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = 'FK_quotations_entered_by')
BEGIN
    ALTER TABLE tbl_quotations ADD CONSTRAINT FK_quotations_entered_by FOREIGN KEY (entered_by_user_id) REFERENCES tbl_employees(id);
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID('tbl_quotations') AND name = 'submitted_at')
BEGIN
    ALTER TABLE tbl_quotations ADD submitted_at DATETIME NULL;
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID('tbl_quotations') AND name = 'finalized_at')
BEGIN
    ALTER TABLE tbl_quotations ADD finalized_at DATETIME NULL;
END
GO

-- amount_gst_inclusive was NOT NULL originally; a freshly 'Sent'
-- quotation now has no amount until submitted.
IF EXISTS (
    SELECT 1 FROM sys.columns
    WHERE object_id = OBJECT_ID('tbl_quotations') AND name = 'amount_gst_inclusive' AND is_nullable = 0
)
BEGIN
    ALTER TABLE tbl_quotations ALTER COLUMN amount_gst_inclusive DECIMAL(10, 2) NULL;
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = 'CK_quotations_status')
BEGIN
    ALTER TABLE tbl_quotations
    ADD CONSTRAINT CK_quotations_status CHECK (quote_status IN ('Sent', 'Submitted', 'Finalized', 'Rejected'));
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.tables WHERE name = 'tbl_tickets')
BEGIN
    CREATE TABLE tbl_tickets (
        ticket_id INT IDENTITY(1,1) PRIMARY KEY,
        request_id INT NOT NULL,
        vendor_id INT NULL,
        uploaded_by_user_id INT NULL,
        file_path VARCHAR(255) NOT NULL,
        original_name VARCHAR(255) NULL,
        pnr_booking_id VARCHAR(100) NULL,
        uploaded_at DATETIME NOT NULL DEFAULT GETDATE(),
        hr_approved_by INT NULL,
        hr_approved_at DATETIME NULL,
        CONSTRAINT FK_tickets_request FOREIGN KEY (request_id) REFERENCES tbl_travel_requests(request_id),
        CONSTRAINT FK_tickets_vendor FOREIGN KEY (vendor_id) REFERENCES tbl_vendors(id),
        CONSTRAINT FK_tickets_uploaded_by FOREIGN KEY (uploaded_by_user_id) REFERENCES tbl_employees(id),
        CONSTRAINT FK_tickets_hr_approved_by FOREIGN KEY (hr_approved_by) REFERENCES tbl_employees(id)
    );
    CREATE INDEX IX_tickets_request ON tbl_tickets (request_id);
END
GO
