-- ==========================================================
-- 034. Employee mobile number is optional.
--
--   tbl_employees.mobile_number becomes NULL-able, so an employee can be
--   added (Employee Master form or bulk upload) without a phone number.
--   When one is given it is still stored as exactly 10 digits
--   (backend/utils/phone.js). Existing numbers are not changed.
--
-- Run BEFORE deploying the backend that uses it. Safe to re-run.
-- ==========================================================
USE travel_desk_db;
GO

IF EXISTS (
    SELECT 1 FROM sys.columns
    WHERE object_id = OBJECT_ID('tbl_employees') AND name = 'mobile_number' AND is_nullable = 0
)
    ALTER TABLE tbl_employees ALTER COLUMN mobile_number VARCHAR(10) NULL;
GO

-- Blank strings saved earlier become NULL (shown as "—").
UPDATE tbl_employees SET mobile_number = NULL WHERE LTRIM(RTRIM(mobile_number)) = '';
GO
