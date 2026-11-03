-- ==========================================
-- 13. NOTIFICATIONS TABLE
-- ==========================================
USE travel_desk_db;
GO

CREATE TABLE tbl_notifications (
    notification_id INT IDENTITY(1,1) PRIMARY KEY,
    user_id INT NOT NULL,
    request_id INT NULL,
    message NVARCHAR(500) NOT NULL,
    channel VARCHAR(20) NOT NULL, -- InApp, Email
    is_read BIT NOT NULL DEFAULT 0,
    created_at DATETIME NOT NULL DEFAULT GETDATE(),
    CONSTRAINT FK_notifications_user FOREIGN KEY (user_id) REFERENCES tbl_employees(id),
    CONSTRAINT FK_notifications_request FOREIGN KEY (request_id) REFERENCES tbl_travel_requests(request_id),
    CONSTRAINT CK_notifications_channel CHECK (channel IN ('InApp', 'Email'))
);
GO

CREATE INDEX IX_notifications_user ON tbl_notifications (user_id, is_read);
GO
