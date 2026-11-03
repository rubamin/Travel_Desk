-- ==========================================================
-- Adds tbl_push_subscriptions — browser push subscriptions for
-- desktop (Web Push) notifications that arrive even when no Travel
-- Desk tab is open. See schema/24_tbl_push_subscriptions.sql for the
-- fresh-install version of this same table; this script upgrades an
-- existing database. Safe to re-run.
-- ==========================================================
USE travel_desk_db;
GO

IF NOT EXISTS (SELECT 1 FROM sys.tables WHERE name = 'tbl_push_subscriptions')
BEGIN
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

    CREATE INDEX IX_push_subscriptions_user ON tbl_push_subscriptions (user_id);
END
GO
