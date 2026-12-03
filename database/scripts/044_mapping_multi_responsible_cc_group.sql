-- ==========================================================
-- 044. Admin / HR Mapping: several Responsible Persons (one Primary),
--      CC users, and a "Group Booking" mapping service.
--
--   1. tbl_hr_mapping_users - every Responsible Person of a mapping row
--      (tbl_hr_admin_service_mapping), exactly one with is_primary = 1.
--      tbl_hr_admin_service_mapping.user_id stays = the PRIMARY person,
--      so everything that reads m.user_id keeps working.
--      All Responsible Persons can act on a request routed through the
--      mapping (view, book, share options, approve the Admin / HR step).
--      The per-user alternate (tbl_mapping_delegation + leave) applies to
--      each of them (backend/utils/hrRouting.js).
--   2. tbl_hr_mapping_cc - CC users of a mapping row (employees). They get
--      the in-app notification and are CC'd on the e-mail for requests
--      routed through the mapping, and can view those requests
--      (read-only, never act).
--   3. service_type 'Group' (Group Booking): when a request has
--      booking_for = 'Group' and an active Group mapping exists for its
--      profit center (exact match beats 'ALL'), that mapping's people
--      handle every service of the request.
--   Backfill: every existing mapping gets its user_id as the primary.
--
-- Safe to re-run.
-- ==========================================================
USE travel_desk_db;
GO

-- ---------- 1. Responsible Persons ----------
IF OBJECT_ID('tbl_hr_mapping_users', 'U') IS NULL
BEGIN
    CREATE TABLE tbl_hr_mapping_users (
        mapping_user_id INT IDENTITY(1,1) PRIMARY KEY,
        mapping_id INT NOT NULL,
        user_id INT NOT NULL,
        is_primary BIT NOT NULL CONSTRAINT DF_hr_mapping_users_primary DEFAULT 0,
        created_at DATETIME NOT NULL CONSTRAINT DF_hr_mapping_users_created DEFAULT GETUTCDATE(),
        CONSTRAINT FK_hr_mapping_users_mapping FOREIGN KEY (mapping_id) REFERENCES tbl_hr_admin_service_mapping(mapping_id),
        CONSTRAINT FK_hr_mapping_users_user FOREIGN KEY (user_id) REFERENCES tbl_employees(id)
    );
    CREATE UNIQUE INDEX UX_hr_mapping_users ON tbl_hr_mapping_users (mapping_id, user_id);
    CREATE INDEX IX_hr_mapping_users_user ON tbl_hr_mapping_users (user_id);
END
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UX_hr_mapping_users_one_primary')
    CREATE UNIQUE INDEX UX_hr_mapping_users_one_primary ON tbl_hr_mapping_users (mapping_id) WHERE is_primary = 1;
GO

-- Backfill: the existing person of each mapping is its primary.
INSERT INTO tbl_hr_mapping_users (mapping_id, user_id, is_primary)
SELECT m.mapping_id, m.user_id, 1
FROM tbl_hr_admin_service_mapping m
WHERE NOT EXISTS (SELECT 1 FROM tbl_hr_mapping_users u WHERE u.mapping_id = m.mapping_id AND u.is_primary = 1)
  AND NOT EXISTS (SELECT 1 FROM tbl_hr_mapping_users u WHERE u.mapping_id = m.mapping_id AND u.user_id = m.user_id);
GO

-- ---------- 2. CC users ----------
IF OBJECT_ID('tbl_hr_mapping_cc', 'U') IS NULL
BEGIN
    CREATE TABLE tbl_hr_mapping_cc (
        mapping_cc_id INT IDENTITY(1,1) PRIMARY KEY,
        mapping_id INT NOT NULL,
        user_id INT NOT NULL,
        created_at DATETIME NOT NULL CONSTRAINT DF_hr_mapping_cc_created DEFAULT GETUTCDATE(),
        CONSTRAINT FK_hr_mapping_cc_mapping FOREIGN KEY (mapping_id) REFERENCES tbl_hr_admin_service_mapping(mapping_id),
        CONSTRAINT FK_hr_mapping_cc_user FOREIGN KEY (user_id) REFERENCES tbl_employees(id)
    );
    CREATE UNIQUE INDEX UX_hr_mapping_cc ON tbl_hr_mapping_cc (mapping_id, user_id);
    CREATE INDEX IX_hr_mapping_cc_user ON tbl_hr_mapping_cc (user_id);
END
GO

-- ---------- 3. 'Group' (Group Booking) mapping service ----------
IF EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = 'CK_hr_mapping_service_type')
    ALTER TABLE tbl_hr_admin_service_mapping DROP CONSTRAINT CK_hr_mapping_service_type;
GO
ALTER TABLE tbl_hr_admin_service_mapping ADD CONSTRAINT CK_hr_mapping_service_type
    CHECK (service_type IN ('Car', 'Train', 'Flight-Domestic', 'Flight-International', 'Hotel', 'Group', 'Finance'));
GO

PRINT '044 applied: mapping Responsible Persons (primary + others), CC users, Group Booking service.';
GO
