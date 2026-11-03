-- ==========================================
-- 09. APPROVAL LOG TABLE
-- ==========================================
-- One row per approval action taken on a request. Powers the approval
-- timeline on the Request View / Request History pages.
-- ==========================================
USE travel_desk_db;
GO

CREATE TABLE tbl_approval_log (
    log_id INT IDENTITY(1,1) PRIMARY KEY,
    request_id INT NOT NULL,
    approval_level VARCHAR(30) NOT NULL, -- Manager, HOD, BusinessHead, HRAdmin, Finance
    approver_user_id INT NULL, -- FK -> tbl_employees(id); nullable for system-generated entries
    action VARCHAR(30) NOT NULL, -- Approved, Rejected, NeedsMoreInfo, Escalated
    comment NVARCHAR(500) NULL,
    acted_at DATETIME NOT NULL DEFAULT GETDATE(),
    CONSTRAINT FK_approval_log_request FOREIGN KEY (request_id) REFERENCES tbl_travel_requests(request_id),
    CONSTRAINT FK_approval_log_approver FOREIGN KEY (approver_user_id) REFERENCES tbl_employees(id),
    CONSTRAINT CK_approval_log_level CHECK (approval_level IN ('Manager', 'HOD', 'BusinessHead', 'HRAdmin', 'Finance')),
    CONSTRAINT CK_approval_log_action CHECK (action IN ('Approved', 'Rejected', 'NeedsMoreInfo', 'Escalated'))
);
GO

CREATE INDEX IX_approval_log_request ON tbl_approval_log (request_id, acted_at);
GO
