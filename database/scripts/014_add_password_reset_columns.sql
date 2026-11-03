-- ==========================================================
-- Adds Forgot Password / Reset Password support:
--   tbl_employees.reset_token_hash    - SHA-256 hash of the one-time
--                                        reset token (the raw token is
--                                        only ever emailed, never
--                                        stored — see
--                                        backend/controllers/authController.js)
--   tbl_employees.reset_token_expires - expiry timestamp for that token
-- Safe to re-run.
-- ==========================================================
USE travel_desk_db;
GO

IF NOT EXISTS (
    SELECT 1 FROM sys.columns
    WHERE object_id = OBJECT_ID('tbl_employees') AND name = 'reset_token_hash'
)
BEGIN
    ALTER TABLE tbl_employees ADD reset_token_hash VARCHAR(255) NULL;
END
GO

IF NOT EXISTS (
    SELECT 1 FROM sys.columns
    WHERE object_id = OBJECT_ID('tbl_employees') AND name = 'reset_token_expires'
)
BEGIN
    ALTER TABLE tbl_employees ADD reset_token_expires DATETIME NULL;
END
GO
