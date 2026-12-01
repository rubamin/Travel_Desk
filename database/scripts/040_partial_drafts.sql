-- ==========================================================
-- 040. Save as Draft at any step (even with details missing) and
--      auto-save when the user leaves / refreshes the Book Travel page.
--
--   * tbl_travel_requests.draft_form: the Book Travel form exactly as the
--     user left it (JSON, incl. the step they were on). Set only while the
--     request is a Draft saved from Book Travel; cleared on Submit.
--   * A half-filled draft may not have a route, dates or Profit Center
--     yet, so those header columns may now be NULL. Submitted requests
--     still always have them (the backend checks everything on Submit).
--
-- Run BEFORE deploying the backend that uses it. Safe to re-run.
-- ==========================================================
USE travel_desk_db;
GO

IF COL_LENGTH('dbo.tbl_travel_requests', 'draft_form') IS NULL
    ALTER TABLE dbo.tbl_travel_requests ADD draft_form NVARCHAR(MAX) NULL;
GO

ALTER TABLE dbo.tbl_travel_requests ALTER COLUMN from_city VARCHAR(100) NULL;
ALTER TABLE dbo.tbl_travel_requests ALTER COLUMN to_city VARCHAR(100) NULL;
ALTER TABLE dbo.tbl_travel_requests ALTER COLUMN departure_datetime DATETIME NULL;
ALTER TABLE dbo.tbl_travel_requests ALTER COLUMN arrival_datetime DATETIME NULL;
ALTER TABLE dbo.tbl_travel_requests ALTER COLUMN profit_center VARCHAR(100) NULL;
GO
