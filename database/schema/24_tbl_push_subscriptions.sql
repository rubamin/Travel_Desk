-- ==========================================
-- 24. PUSH SUBSCRIPTIONS TABLE
-- One row per browser/device that has turned on desktop (Web Push)
-- notifications. See backend/utils/webPush.js.
-- ==========================================
USE travel_desk_db;
GO

CREATE TABLE tbl_push_subscriptions (
    push_subscription_id INT IDENTITY(1,1) PRIMARY KEY,
    user_id INT NOT NULL,
    endpoint VARCHAR(800) NOT NULL,
    p256dh VARCHAR(255) NOT NULL,
    auth VARCHAR(100) NOT NULL,
    user_agent NVARCHAR(400) NULL,
    created_at DATETIME NOT NULL DEFAULT GETDATE(),
    updated_at DATETIME NOT NULL DEFAULT GETDATE(),
    CONSTRAINT FK_push_subscriptions_user FOREIGN KEY (user_id) REFERENCES tbl_employees(id),
    CONSTRAINT UQ_push_subscriptions_endpoint UNIQUE (endpoint)
);
GO

CREATE INDEX IX_push_subscriptions_user ON tbl_push_subscriptions (user_id);
GO
