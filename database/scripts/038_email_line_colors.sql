-- ==========================================================
-- 038. E-mail line colours (Main Admin > Email Templates >
--      Logo, header & footer).
--
--   tbl_email_layout.account_line_color - the line along the top of the
--       account / password e-mails (built-in: red #c8102e).
--   tbl_email_layout.line_color         - the line along the top of every
--       other e-mail and its button (built-in: indigo #4f46e5).
--   NULL = the built-in colour. Format: #rrggbb.
--
-- See backend/utils/emailTemplates/index.js. Without this script the
-- e-mails keep the built-in colours. Safe to re-run.
-- ==========================================================
USE travel_desk_db;
GO

IF COL_LENGTH('tbl_email_layout', 'account_line_color') IS NULL
    ALTER TABLE tbl_email_layout ADD account_line_color VARCHAR(7) NULL;
GO

IF COL_LENGTH('tbl_email_layout', 'line_color') IS NULL
    ALTER TABLE tbl_email_layout ADD line_color VARCHAR(7) NULL;
GO
