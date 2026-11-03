-- ==========================================================
-- Upgrades an existing tbl_vendors to the current schema: adds an
-- is_active BIT column (migrating any existing active_status text
-- value across), then drops active_status. Safe to re-run.
-- ==========================================================
USE travel_desk_db;
GO

IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID('tbl_vendors') AND name = 'is_active')
BEGIN
    ALTER TABLE tbl_vendors ADD is_active BIT NOT NULL DEFAULT 1;
END
GO

IF EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID('tbl_vendors') AND name = 'active_status')
BEGIN
    UPDATE tbl_vendors SET is_active = CASE WHEN active_status = 'Active' THEN 1 ELSE 0 END;
    ALTER TABLE tbl_vendors DROP COLUMN active_status;
END
GO
