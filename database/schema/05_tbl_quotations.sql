-- ==========================================
-- 05. VENDOR QUOTATIONS TABLE
-- ==========================================
USE travel_desk_db;
GO

CREATE TABLE tbl_quotations (
    quote_id INT IDENTITY(1,1) PRIMARY KEY,
    request_id INT FOREIGN KEY REFERENCES tbl_travel_requests(request_id),
    vendor_code VARCHAR(50),
    quotation_number VARCHAR(50) NOT NULL,
    from_location VARCHAR(100),
    to_location VARCHAR(100),
    travel_date DATE,
    travel_type VARCHAR(50),
    flight_train_car_no VARCHAR(100),
    distance_km DECIMAL(8,2) NULL,
    -- Nullable: a freshly 'Sent' quotation has no amount until the
    -- vendor (or HR on their behalf) actually submits one.
    amount_gst_inclusive DECIMAL(10,2) NULL,
    quote_status VARCHAR(50) NOT NULL DEFAULT 'Sent', -- Sent, Submitted, Finalized, Rejected
    -- When this quotation request was sent to the vendor — needed to
    -- compute "average quotation response time" per vendor in
    -- GET /api/reports/vendor-performance.
    sent_at DATETIME NOT NULL DEFAULT GETDATE(),
    -- Set when HR fills/edits this quotation on behalf of a vendor who
    -- hasn't responded (same form as the vendor's, just HR-authored).
    is_hr_entered BIT NOT NULL DEFAULT 0,
    entered_by_user_id INT NULL, -- FK -> tbl_employees(id), the HR Admin, when is_hr_entered = 1
    submitted_at DATETIME NULL,
    finalized_at DATETIME NULL,
    CONSTRAINT FK_quotations_entered_by FOREIGN KEY (entered_by_user_id) REFERENCES tbl_employees(id),
    CONSTRAINT CK_quotations_status CHECK (quote_status IN ('Sent', 'Submitted', 'Finalized', 'Rejected'))
);
GO
