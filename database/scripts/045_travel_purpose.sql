-- ==========================================================
-- 045. Reason & Purpose of Travel (mandatory on every request).
--
--   Adds tbl_travel_requests.travel_purpose. The Book Travel form
--   requires it on every submission (Self / On Behalf Of / Visitor /
--   Group, every request type); a saved draft may leave it empty.
--   Separate from the optional business_justification field.
--   Existing requests keep NULL (shown as "—").
--
-- Run BEFORE deploying the backend that uses it. Safe to re-run.
-- ==========================================================
USE travel_desk_db;
GO

IF COL_LENGTH('tbl_travel_requests', 'travel_purpose') IS NULL
    ALTER TABLE tbl_travel_requests ADD travel_purpose NVARCHAR(1000) NULL;
GO
