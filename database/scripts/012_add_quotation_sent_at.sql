-- ==========================================================
-- Adds sent_at to tbl_quotations (needed for the vendor-performance
-- report's "average quotation response time" metric). Backfills
-- existing rows with their current value as a reasonable default
-- since the true send time predates this column. Safe to re-run.
-- ==========================================================
USE travel_desk_db;
GO

IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID('tbl_quotations') AND name = 'sent_at')
BEGIN
    ALTER TABLE tbl_quotations ADD sent_at DATETIME NOT NULL DEFAULT GETDATE();
END
GO
