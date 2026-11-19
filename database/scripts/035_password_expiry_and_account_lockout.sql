-- ==========================================================
-- 035. Password policy: account lockout after wrong passwords.
--
--   tbl_employees.failed_login_count - wrong passwords in a row. Goes
--       back to 0 on a successful sign-in, when the account is locked,
--       and when an admin unlocks it.
--   tbl_employees.locked_until       - (UTC) after 3 wrong passwords the
--       account is locked for 30 minutes; sign-in is refused until this
--       time even with the right password. The Main Admin can clear it
--       from Employee Master ("Unlock").
--
-- Password expiry (90 days) needs no new column: it uses the existing
-- password_changed_at (029_secure_login.sql).
--
-- See backend/utils/passwordConstants.js and passwordService.js.
-- Run BEFORE deploying the backend that uses it. Safe to re-run.
-- ==========================================================
USE travel_desk_db;
GO

IF NOT EXISTS (
    SELECT 1 FROM sys.columns
    WHERE object_id = OBJECT_ID('tbl_employees') AND name = 'failed_login_count'
)
BEGIN
    ALTER TABLE tbl_employees ADD failed_login_count INT NOT NULL
        CONSTRAINT DF_employees_failed_login_count DEFAULT 0 WITH VALUES;
END
GO

IF NOT EXISTS (
    SELECT 1 FROM sys.columns
    WHERE object_id = OBJECT_ID('tbl_employees') AND name = 'locked_until'
)
BEGIN
    ALTER TABLE tbl_employees ADD locked_until DATETIME2(3) NULL;
END
GO
