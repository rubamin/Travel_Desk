-- ==========================================
-- 15. TICKETS TABLE
-- ==========================================
-- Uploaded ticket/booking-confirmation/invoice for a finalized (or
-- vendor-not-required, e.g. Taxi) booking. Visibility rule: Employee/
-- HOD only ever see a ticket once HR has approved it (hr_approved_by/
-- hr_approved_at populated) — see GET /api/requests/:id/tickets.
-- ==========================================
USE travel_desk_db;
GO

CREATE TABLE tbl_tickets (
    ticket_id INT IDENTITY(1,1) PRIMARY KEY,
    request_id INT NOT NULL,
    vendor_id INT NULL, -- FK -> tbl_vendors(id); NULL when no vendor was involved (e.g. Taxi)
    uploaded_by_user_id INT NULL, -- FK -> tbl_employees(id); NULL when uploaded via a vendor token session
    file_path VARCHAR(255) NOT NULL,
    original_name VARCHAR(255) NULL,
    pnr_booking_id VARCHAR(100) NULL,
    uploaded_at DATETIME NOT NULL DEFAULT GETDATE(),
    hr_approved_by INT NULL, -- FK -> tbl_employees(id)
    hr_approved_at DATETIME NULL,
    -- Set by the daily flight-reminder job (backend/jobs/flightReminderJob.js)
    -- once a departure reminder has been sent, so it's never sent twice.
    reminder_sent_at DATETIME NULL,
    CONSTRAINT FK_tickets_request FOREIGN KEY (request_id) REFERENCES tbl_travel_requests(request_id),
    CONSTRAINT FK_tickets_vendor FOREIGN KEY (vendor_id) REFERENCES tbl_vendors(id),
    CONSTRAINT FK_tickets_uploaded_by FOREIGN KEY (uploaded_by_user_id) REFERENCES tbl_employees(id),
    CONSTRAINT FK_tickets_hr_approved_by FOREIGN KEY (hr_approved_by) REFERENCES tbl_employees(id)
);
GO

CREATE INDEX IX_tickets_request ON tbl_tickets (request_id);
GO
