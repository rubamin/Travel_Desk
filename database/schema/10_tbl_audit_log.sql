-- ==========================================
-- 10. AUDIT LOG TABLE
-- ==========================================
-- General-purpose change trail (created/updated/deleted/submitted, etc.)
-- for a request. Combined with tbl_approval_log to render the full
-- Request History timeline.
-- ==========================================
USE travel_desk_db;
GO

CREATE TABLE tbl_audit_log (
    audit_id INT IDENTITY(1,1) PRIMARY KEY,
    request_id INT NULL, -- FK -> tbl_travel_requests(request_id); nullable for non-request-scoped events
    user_id INT NULL, -- FK -> tbl_employees(id); nullable for system actions
    action VARCHAR(100) NOT NULL, -- e.g. 'Created', 'Updated', 'Deleted', 'Submitted'
    old_value NVARCHAR(MAX) NULL,
    new_value NVARCHAR(MAX) NULL,
    created_at DATETIME NOT NULL DEFAULT GETDATE(),
    CONSTRAINT FK_audit_log_request FOREIGN KEY (request_id) REFERENCES tbl_travel_requests(request_id),
    CONSTRAINT FK_audit_log_user FOREIGN KEY (user_id) REFERENCES tbl_employees(id)
);
GO

CREATE INDEX IX_audit_log_request ON tbl_audit_log (request_id, created_at);
GO
