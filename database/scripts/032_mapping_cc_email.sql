-- ==========================================================
-- 032. CC e-mail on the Admin / HR mapping.
--
--   tbl_hr_admin_service_mapping.cc_email - optional e-mail address(es)
--   (comma separated, e.g. admin@rubamin.com) copied on every e-mail the
--   mapped Admin / HR person gets for a request routed through that
--   Service + Profit Center (backend/utils/notificationService.js).
--   The Mapping screen shows one row per Service + Responsible Person +
--   CC, with all its profit centers together - the same layout as the
--   Travel Desk contact sheet.
--
-- Safe to re-run.
-- ==========================================================
USE travel_desk_db;
GO

IF COL_LENGTH('tbl_hr_admin_service_mapping', 'cc_email') IS NULL
    ALTER TABLE tbl_hr_admin_service_mapping ADD cc_email NVARCHAR(500) NULL;
GO
