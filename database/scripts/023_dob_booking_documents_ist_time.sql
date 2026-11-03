-- ==========================================================
-- 023: Date of Birth (admin-only), per-booking ticket / document
--      uploads with HR remarks, and consistent India time.
--
-- Run AFTER 022, on BOTH a fresh install and an existing database,
-- before starting the new backend. Safe to re-run.
-- ==========================================================
USE travel_desk_db;
GO

-- ---------- 1. Employee Date of Birth ----------
-- Entered / changed by Main Admin only (Employee Master). Never sent to
-- any other screen — only the AGE calculated from it is shown (train
-- booking, group travelers, My Profile).
IF COL_LENGTH('tbl_employees', 'date_of_birth') IS NULL
    ALTER TABLE tbl_employees ADD date_of_birth DATE NULL;
GO

-- ---------- 2. Tickets / documents per booking ----------
-- One request can have several bookings (each journey / car, each hotel,
-- each add-on car). HR uploads a ticket or document for EACH booking
-- and/or writes a remark — at least one of the two is required.
--   item_type  : 'Journey' | 'Hotel' | 'Car'   (NULL = old whole-request ticket)
--   item_id    : tbl_travel_request_journey.journey_id / _hotel.hotel_id / _cars.car_id
--   service_type: Car | Train | Flight-Domestic | Flight-International | Hotel
IF COL_LENGTH('tbl_tickets', 'item_type') IS NULL
    ALTER TABLE tbl_tickets ADD item_type VARCHAR(20) NULL;
GO
IF COL_LENGTH('tbl_tickets', 'item_id') IS NULL
    ALTER TABLE tbl_tickets ADD item_id INT NULL;
GO
IF COL_LENGTH('tbl_tickets', 'service_type') IS NULL
    ALTER TABLE tbl_tickets ADD service_type VARCHAR(30) NULL;
GO
IF COL_LENGTH('tbl_tickets', 'hr_remarks') IS NULL
    ALTER TABLE tbl_tickets ADD hr_remarks NVARCHAR(1000) NULL;
GO
-- A remark-only entry has no file.
ALTER TABLE tbl_tickets ALTER COLUMN file_path VARCHAR(255) NULL;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_tickets_item')
    CREATE INDEX IX_tickets_item ON tbl_tickets (request_id, item_type, item_id);
GO

-- ---------- 3. India time everywhere ----------
-- The app now stores every moment in UTC and shows it in Asia/Kolkata.
-- (a) Column defaults GETDATE() -> GETUTCDATE().
DECLARE @sql NVARCHAR(MAX) = N'';
SELECT @sql = @sql +
    N'ALTER TABLE ' + QUOTENAME(t.name) + N' DROP CONSTRAINT ' + QUOTENAME(dc.name) + N'; ' +
    N'ALTER TABLE ' + QUOTENAME(t.name) + N' ADD CONSTRAINT ' + QUOTENAME(dc.name) +
    N' DEFAULT (GETUTCDATE()) FOR ' + QUOTENAME(c.name) + N'; '
FROM sys.default_constraints dc
INNER JOIN sys.tables t ON t.object_id = dc.parent_object_id
INNER JOIN sys.columns c ON c.object_id = dc.parent_object_id AND c.column_id = dc.parent_column_id
WHERE LOWER(REPLACE(REPLACE(dc.definition, '(', ''), ')', '')) = 'getdate';
IF LEN(@sql) > 0 EXEC sp_executesql @sql;
GO

-- (b) One-time shift of timestamps already written with GETDATE()
-- (SQL Server local time) into UTC. Booking dates the user typed
-- (journey / hotel / car times, trip dates) are NOT touched.
-- Does nothing if this SQL Server already runs on UTC.
IF OBJECT_ID('tbl_schema_flags', 'U') IS NULL
    CREATE TABLE tbl_schema_flags (flag_name VARCHAR(100) PRIMARY KEY, applied_at DATETIME NOT NULL DEFAULT (GETUTCDATE()));
GO
IF NOT EXISTS (SELECT 1 FROM tbl_schema_flags WHERE flag_name = '023_utc_timestamps')
BEGIN
    DECLARE @offset INT = DATEDIFF(MINUTE, GETUTCDATE(), GETDATE());
    IF @offset <> 0
    BEGIN
        DECLARE @shift NVARCHAR(MAX) = N'';
        -- Every (table, column) pair the app fills with "now".
        DECLARE @cols TABLE (tbl SYSNAME, col SYSNAME);
        INSERT INTO @cols VALUES
            ('tbl_travel_requests', 'created_at'), ('tbl_employees', 'created_at'),
            ('tbl_approval_log', 'acted_at'), ('tbl_audit_log', 'created_at'), ('tbl_notifications', 'created_at'),
            ('tbl_attachments', 'uploaded_at'), ('tbl_tickets', 'uploaded_at'), ('tbl_tickets', 'hr_approved_at'),
            ('tbl_tickets', 'reminder_sent_at'), ('tbl_quotations', 'sent_at'), ('tbl_quotations', 'submitted_at'),
            ('tbl_quotations', 'finalized_at'), ('tbl_quotations', 'bh_action_at'),
            ('tbl_expense_claims', 'created_at'), ('tbl_expense_claims', 'submitted_at'),
            ('tbl_expense_claims', 'finance_approved_at'), ('tbl_expense_claims', 'settled_at'),
            ('tbl_expense_claim_items', 'created_at'), ('tbl_expense_claim_bills', 'uploaded_at'),
            ('tbl_settlements', 'settled_at'), ('tbl_employee_saved_documents', 'uploaded_at'),
            ('tbl_visa_document_requests', 'requested_at'), ('tbl_push_subscriptions', 'created_at'),
            ('tbl_push_subscriptions', 'updated_at'), ('tbl_travel_request_members', 'created_at'),
            ('tbl_hr_admin_service_mapping', 'created_at'), ('tbl_hotel_budget_policy', 'created_at'),
            ('tbl_travel_policy', 'created_at');
        SELECT @shift = @shift +
            N'UPDATE ' + QUOTENAME(c.tbl) + N' SET ' + QUOTENAME(c.col) + N' = DATEADD(MINUTE, ' +
            CAST(-@offset AS NVARCHAR(10)) + N', ' + QUOTENAME(c.col) + N') WHERE ' + QUOTENAME(c.col) + N' IS NOT NULL; '
        FROM @cols c
        WHERE COL_LENGTH(c.tbl, c.col) IS NOT NULL;
        IF LEN(@shift) > 0 EXEC sp_executesql @shift;
        PRINT 'Shifted existing timestamps by ' + CAST(-@offset AS VARCHAR(10)) + ' minutes to UTC.';
    END
    INSERT INTO tbl_schema_flags (flag_name) VALUES ('023_utc_timestamps');
END
GO

PRINT '023 applied: date_of_birth, per-booking tickets/remarks, UTC timestamps.';
GO
