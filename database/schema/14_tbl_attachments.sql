-- ==========================================
-- 14. ATTACHMENTS TABLE
-- ==========================================
-- Supersedes tbl_travel_requests.attachment_path (kept only for
-- backward compatibility) — a request can now have multiple files,
-- e.g. the mandatory Aadhaar Card, any number of pasted screenshots,
-- and visa documents (tied to a specific tbl_visa_document_requests
-- row via visa_req_id).
-- ==========================================
USE travel_desk_db;
GO

CREATE TABLE tbl_attachments (
    attachment_id INT IDENTITY(1,1) PRIMARY KEY,
    request_id INT NOT NULL,
    file_type VARCHAR(30) NOT NULL, -- Aadhaar, Visa, Other
    file_path VARCHAR(255) NOT NULL,
    original_name VARCHAR(255) NULL,
    mime_type VARCHAR(100) NULL,
    file_size_bytes INT NULL,
    uploaded_by_user_id INT NULL,
    is_paste_screenshot BIT NOT NULL DEFAULT 0,
    -- Set only for file_type = 'Visa' — links this file back to the
    -- specific visa document request it was submitted for. FK added
    -- in schema/21_tbl_visa_document_requests.sql (that table doesn't
    -- exist yet at this point in a fresh install).
    visa_req_id INT NULL,
    uploaded_at DATETIME NOT NULL DEFAULT GETDATE(),
    CONSTRAINT FK_attachments_request FOREIGN KEY (request_id) REFERENCES tbl_travel_requests(request_id),
    CONSTRAINT FK_attachments_uploaded_by FOREIGN KEY (uploaded_by_user_id) REFERENCES tbl_employees(id),
    CONSTRAINT CK_attachments_file_type CHECK (file_type IN ('Aadhaar', 'Visa', 'Other'))
);
GO

CREATE INDEX IX_attachments_request ON tbl_attachments (request_id);
CREATE INDEX IX_attachments_visa_req ON tbl_attachments (visa_req_id);
GO
