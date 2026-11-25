-- ==========================================================
-- 036. Editable e-mail templates (Main Admin > Email Templates).
--
-- The LIST of e-mails is fixed in code (backend/utils/emailTemplates/
-- definitions.js): templates cannot be created or deleted. These tables
-- only hold what the Main Admin changed:
--
--   tbl_email_templates - one row per template the admin edited
--       (subject, heading, body). No row = the built-in default text.
--       "Restore default" deletes the row.
--   tbl_email_layout    - single row (id = 1): the logo, header and
--       footer shared by every e-mail. No row = built-in defaults.
--
-- Also: wrong passwords before an account is locked went from 3 to 5
-- (backend/utils/passwordConstants.js, no schema change).
--
-- Run BEFORE deploying the backend that uses it. Safe to re-run.
-- Until it is run, e-mails keep going out with the built-in text.
-- ==========================================================
USE travel_desk_db;
GO

IF OBJECT_ID('tbl_email_templates', 'U') IS NULL
BEGIN
    CREATE TABLE tbl_email_templates (
        template_key VARCHAR(60) NOT NULL CONSTRAINT PK_email_templates PRIMARY KEY,
        subject NVARCHAR(300) NOT NULL,
        heading NVARCHAR(300) NULL,
        body_html NVARCHAR(MAX) NOT NULL,
        updated_by INT NULL CONSTRAINT FK_email_templates_updated_by REFERENCES tbl_employees(id),
        updated_at DATETIME2(3) NOT NULL CONSTRAINT DF_email_templates_updated_at DEFAULT SYSUTCDATETIME()
    );
END
GO

IF OBJECT_ID('tbl_email_layout', 'U') IS NULL
BEGIN
    CREATE TABLE tbl_email_layout (
        id INT NOT NULL CONSTRAINT PK_email_layout PRIMARY KEY
            CONSTRAINT CK_email_layout_single_row CHECK (id = 1),
        show_logo BIT NOT NULL CONSTRAINT DF_email_layout_show_logo DEFAULT 1,
        header_html NVARCHAR(MAX) NULL,
        footer_html NVARCHAR(MAX) NULL,
        -- Uploaded logo (PNG/JPG/GIF, max 1 MB). NULL = backend/assets/logo-web.png
        logo_data VARBINARY(MAX) NULL,
        logo_mime VARCHAR(50) NULL,
        logo_name NVARCHAR(200) NULL,
        updated_by INT NULL CONSTRAINT FK_email_layout_updated_by REFERENCES tbl_employees(id),
        updated_at DATETIME2(3) NOT NULL CONSTRAINT DF_email_layout_updated_at DEFAULT SYSUTCDATETIME()
    );
END
GO
