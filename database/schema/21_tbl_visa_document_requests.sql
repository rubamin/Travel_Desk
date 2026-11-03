-- ==========================================
-- 21. VISA DOCUMENT REQUEST TABLE
-- ==========================================
USE travel_desk_db;
GO

CREATE TABLE tbl_visa_document_requests (
    visa_req_id INT IDENTITY(1,1) PRIMARY KEY,
    request_id INT NOT NULL,
    requested_by_user_id INT NOT NULL, -- FK -> tbl_employees(id), the HR Admin
    requested_at DATETIME NOT NULL DEFAULT GETDATE(),
    status VARCHAR(20) NOT NULL DEFAULT 'Requested', -- Requested, Submitted, Completed
    CONSTRAINT FK_visa_requests_request FOREIGN KEY (request_id) REFERENCES tbl_travel_requests(request_id),
    CONSTRAINT FK_visa_requests_requested_by FOREIGN KEY (requested_by_user_id) REFERENCES tbl_employees(id),
    CONSTRAINT CK_visa_requests_status CHECK (status IN ('Requested', 'Submitted', 'Completed'))
);
GO

CREATE INDEX IX_visa_requests_request ON tbl_visa_document_requests (request_id);
GO

-- Deferred from schema/14_tbl_attachments.sql — this table didn't
-- exist yet when that one ran.
ALTER TABLE tbl_attachments ADD CONSTRAINT FK_attachments_visa_req FOREIGN KEY (visa_req_id) REFERENCES tbl_visa_document_requests(visa_req_id);
GO
