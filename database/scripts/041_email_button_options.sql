-- ==========================================================
-- 041. E-mail button options (Admin > Email Templates).
--
--   Per template:
--     button_label - text on the button (NULL = the built-in text, e.g.
--                    "Sign in", "View Request")
--     show_button  - 0 hides the button (NULL / 1 = shown)
--   Where the button goes: the {{button}} placeholder in the mail body
--   (no placeholder = under the body, as before). Stored in body_html.
--
-- Run BEFORE deploying the backend that uses it. Safe to re-run.
-- Until it is run, e-mails keep working with the built-in button.
-- ==========================================================
USE travel_desk_db;
GO

IF COL_LENGTH('dbo.tbl_email_templates', 'button_label') IS NULL
    ALTER TABLE dbo.tbl_email_templates ADD button_label NVARCHAR(60) NULL;
GO

IF COL_LENGTH('dbo.tbl_email_templates', 'show_button') IS NULL
    ALTER TABLE dbo.tbl_email_templates ADD show_button BIT NULL;
GO
