-- ==========================================================
-- 046. Hotel approval workflow + rich-text travel options + several
--      Primary persons on an Admin / HR mapping.
--
--   1. Approval Workflow gets a "Hotel" tab (request_type 'Hotel'). When a
--      Train / Domestic Flight request has Hotel Required, the Hotel tab's
--      approval steps are added to that request's workflow (before Admin /
--      HR - Booking; a step already in the chain is not added twice). A
--      hotel booked above hotel policy uses the Hotel tab's deviation
--      approvers. Default: Reporting Manager -> Admin / HR - Booking;
--      deviation: Business Head.
--   2. tbl_travel_option_messages - Admin / HR shares travel options as a
--      rich-text message (pasted images / PDFs inside the text), and the
--      traveler replies the same way with the option they choose.
--   3. Several Primary persons per Admin / HR mapping: drops the
--      "one primary per mapping" unique index from 044.
--
-- Run AFTER 043, 044, 045 and BEFORE deploying the backend that uses it.
-- Safe to re-run.
-- ==========================================================
USE travel_desk_db;
GO

-- 1. Hotel workflow -----------------------------------------------------
IF EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = 'CK_approval_workflow_type')
    ALTER TABLE tbl_approval_workflow DROP CONSTRAINT CK_approval_workflow_type;
GO
ALTER TABLE tbl_approval_workflow ADD CONSTRAINT CK_approval_workflow_type
    CHECK (request_type IN ('Car', 'Train', 'Flight-Domestic', 'Flight-International', 'Hotel'));
GO
IF NOT EXISTS (SELECT 1 FROM tbl_approval_workflow WHERE request_type = 'Hotel')
    INSERT INTO tbl_approval_workflow (request_type, stage, step_order, approver_role) VALUES
        ('Hotel', 'Approval', 1, 'Manager'),
        ('Hotel', 'Approval', 2, 'HRAdmin'),
        ('Hotel', 'Deviation', 1, 'BusinessHead');
GO

-- 2. Rich-text option messages --------------------------------------------
IF OBJECT_ID('tbl_travel_option_messages', 'U') IS NULL
BEGIN
    CREATE TABLE tbl_travel_option_messages (
        message_id INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_travel_option_messages PRIMARY KEY,
        request_id INT NOT NULL,
        round_no INT NOT NULL,                       -- each "share" by Admin / HR starts a new round
        author_user_id INT NOT NULL,
        author_kind VARCHAR(10) NOT NULL
            CONSTRAINT CK_travel_option_messages_kind CHECK (author_kind IN ('HR', 'Traveler')),
        body_html NVARCHAR(MAX) NOT NULL,            -- sanitized HTML; pasted images / PDFs as data: URIs
        created_at DATETIME NOT NULL CONSTRAINT DF_travel_option_messages_created DEFAULT GETUTCDATE(),
        is_active BIT NOT NULL CONSTRAINT DF_travel_option_messages_active DEFAULT 1
    );
    CREATE INDEX IX_travel_option_messages_request ON tbl_travel_option_messages (request_id, is_active);
END
GO

-- 3. Several Primary persons per mapping -----------------------------------
IF EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UX_hr_mapping_users_one_primary')
    DROP INDEX UX_hr_mapping_users_one_primary ON tbl_hr_mapping_users;
GO

PRINT '046 applied: Hotel workflow, rich-text travel option messages, several Primary persons per mapping.';
GO
