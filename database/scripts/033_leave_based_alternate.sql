-- ==========================================================
-- 033. Alternate user without dates + "My Leave" on the profile.
--
--   1. tbl_mapping_delegation - Main Admin now picks ONLY the alternate
--      user of a mapped Admin / HR or Finance user (no From / To dates).
--      from_date / to_date become NULL-able and are no longer used.
--   2. tbl_user_leaves - the mapped user adds their own leave from
--      My Profile. While a leave covers today (IST), everything mapped
--      to them goes to their alternate; the day after it ends it comes
--      back to them (backend/utils/mappingDelegation.js).
--      Date ranges already set on an alternate (030) that have not ended
--      yet are copied in as leaves, so nothing changes for them.
--   3. Drops tbl_hr_admin_service_mapping.cc_email if 032 was run
--      (CC on the mapping was removed).
--
-- Run BEFORE deploying the backend that uses it. Safe to re-run.
-- ==========================================================
USE travel_desk_db;
GO

-- 2. Leaves.
IF OBJECT_ID('tbl_user_leaves', 'U') IS NULL
BEGIN
    CREATE TABLE tbl_user_leaves (
        leave_id INT IDENTITY(1,1) PRIMARY KEY,
        user_id INT NOT NULL,
        from_date DATE NOT NULL,
        to_date DATE NOT NULL,
        reason NVARCHAR(200) NULL,
        is_cancelled BIT NOT NULL CONSTRAINT DF_user_leaves_cancelled DEFAULT 0,
        created_at DATETIME NOT NULL CONSTRAINT DF_user_leaves_created DEFAULT GETUTCDATE(),
        updated_at DATETIME NULL,
        CONSTRAINT FK_user_leaves_user FOREIGN KEY (user_id) REFERENCES tbl_employees(id),
        CONSTRAINT CK_user_leaves_dates CHECK (from_date <= to_date)
    );
    CREATE INDEX IX_user_leaves_user_dates ON tbl_user_leaves (user_id, from_date, to_date);
END
GO

-- 1. Alternate without dates (carry existing ranges over as leaves first).
IF COL_LENGTH('tbl_mapping_delegation', 'from_date') IS NOT NULL
BEGIN
    EXEC('
        INSERT INTO tbl_user_leaves (user_id, from_date, to_date, reason)
        SELECT d.user_id, d.from_date, d.to_date, N''Moved from the alternate date range''
        FROM tbl_mapping_delegation d
        WHERE d.from_date IS NOT NULL AND d.to_date IS NOT NULL
          AND d.to_date >= CAST(DATEADD(MINUTE, 330, GETUTCDATE()) AS DATE)
          AND NOT EXISTS (SELECT 1 FROM tbl_user_leaves l
                          WHERE l.user_id = d.user_id AND l.from_date = d.from_date AND l.to_date = d.to_date);
    ');
END
GO
IF EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = 'CK_mapping_delegation_dates')
    ALTER TABLE tbl_mapping_delegation DROP CONSTRAINT CK_mapping_delegation_dates;
GO
IF COL_LENGTH('tbl_mapping_delegation', 'from_date') IS NOT NULL
    ALTER TABLE tbl_mapping_delegation ALTER COLUMN from_date DATE NULL;
GO
IF COL_LENGTH('tbl_mapping_delegation', 'to_date') IS NOT NULL
    ALTER TABLE tbl_mapping_delegation ALTER COLUMN to_date DATE NULL;
GO
IF COL_LENGTH('tbl_mapping_delegation', 'from_date') IS NOT NULL
    EXEC('UPDATE tbl_mapping_delegation SET from_date = NULL, to_date = NULL');
GO

-- 3. CC removed from the mapping.
IF COL_LENGTH('tbl_hr_admin_service_mapping', 'cc_email') IS NOT NULL
    ALTER TABLE tbl_hr_admin_service_mapping DROP COLUMN cc_email;
GO

PRINT '033 applied: alternate without dates, tbl_user_leaves, mapping CC removed.';
GO
