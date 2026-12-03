-- ==========================================================
-- 043. Dedicated approval workflows per request type + Travel Options.
--
--   1. Two new workflow step types:
--        CMD        -> the active employee with the CMD role
--        HROptions  -> "Admin / HR - Travel Options & Amount": Admin / HR
--                      may share travel options with the traveler (the
--                      traveler picks one and sends it back), then
--                      confirms the (tentative) amount. Above policy ->
--                      the Policy Deviation steps follow, and every
--                      approver sees the policy alert.
--        HRAdmin    -> "Admin / HR - Booking" (unchanged: books tickets)
--   2. tbl_request_type_settings - per request type: vendor quotation
--      option on / off (off for Car and Train).
--   3. tbl_travel_options + option columns on tbl_travel_requests.
--   4. Sets the four workflows agreed with the business:
--        Car                  : Reporting Manager -> Admin / HR Booking
--        Train                : Admin / HR Options -> Reporting Manager -> Admin / HR Booking
--        Flight-Domestic      : Reporting Manager -> Admin / HR Options -> (deviation: Business Head) -> Admin / HR Booking
--        Flight-International : Business Head -> CMD -> Admin / HR Options -> Admin / HR Booking
--      (Main Admin can change them later on the Approval Workflow screen.)
--
-- Run BEFORE deploying the backend that uses it. Safe to re-run
-- (step 4 re-writes the four workflows each time it runs).
-- ==========================================================
USE travel_desk_db;
GO

-- 1. Step types ------------------------------------------------------
IF EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = 'CK_approval_workflow_role')
    ALTER TABLE tbl_approval_workflow DROP CONSTRAINT CK_approval_workflow_role;
GO
ALTER TABLE tbl_approval_workflow ADD CONSTRAINT CK_approval_workflow_role
    CHECK (approver_role IN ('HRAdmin', 'HROptions', 'Manager', 'BusinessHead', 'CMD', 'SpecificUser'));
GO

IF EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = 'CK_approval_log_level')
    ALTER TABLE tbl_approval_log DROP CONSTRAINT CK_approval_log_level;
GO
ALTER TABLE tbl_approval_log ADD CONSTRAINT CK_approval_log_level
    CHECK (approval_level IN ('Manager', 'BusinessHead', 'CMD', 'HRAdmin', 'HROptions', 'Finance', 'TravelHead', 'MainAdmin', 'SpecificUser'));
GO

-- 2. Per request type settings ----------------------------------------
IF OBJECT_ID('tbl_request_type_settings', 'U') IS NULL
BEGIN
    CREATE TABLE tbl_request_type_settings (
        request_type VARCHAR(30) NOT NULL CONSTRAINT PK_request_type_settings PRIMARY KEY,
        quotations_enabled BIT NOT NULL CONSTRAINT DF_request_type_settings_quotes DEFAULT 1,
        updated_by INT NULL,
        updated_at DATETIME NOT NULL CONSTRAINT DF_request_type_settings_updated DEFAULT GETUTCDATE()
    );
END
GO
MERGE tbl_request_type_settings AS t
USING (VALUES ('Car', 0), ('Train', 0), ('Flight-Domestic', 1), ('Flight-International', 1)) AS s (request_type, quotations_enabled)
    ON t.request_type = s.request_type
WHEN MATCHED THEN UPDATE SET quotations_enabled = s.quotations_enabled, updated_at = GETUTCDATE()
WHEN NOT MATCHED THEN INSERT (request_type, quotations_enabled) VALUES (s.request_type, s.quotations_enabled);
GO

-- 3. Travel options ----------------------------------------------------
IF OBJECT_ID('tbl_travel_options', 'U') IS NULL
BEGIN
    CREATE TABLE tbl_travel_options (
        option_id INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_travel_options PRIMARY KEY,
        request_id INT NOT NULL,
        round_no INT NOT NULL CONSTRAINT DF_travel_options_round DEFAULT 1,  -- each "share" is a new round
        option_no INT NOT NULL,
        details NVARCHAR(1000) NOT NULL,      -- e.g. "12951 Rajdhani, 3A, dep 16:35, arr 08:35"
        amount DECIMAL(12, 2) NULL,           -- fare incl. GST (all travelers)
        shared_by INT NULL,
        shared_at DATETIME NOT NULL CONSTRAINT DF_travel_options_shared DEFAULT GETUTCDATE(),
        is_active BIT NOT NULL CONSTRAINT DF_travel_options_active DEFAULT 1,
        is_selected BIT NOT NULL CONSTRAINT DF_travel_options_selected DEFAULT 0,
        selected_by INT NULL,
        selected_at DATETIME NULL,
        selection_remarks NVARCHAR(500) NULL
    );
    CREATE INDEX IX_travel_options_request ON tbl_travel_options (request_id, is_active);
END
GO

IF COL_LENGTH('tbl_travel_requests', 'options_status') IS NULL
    ALTER TABLE tbl_travel_requests ADD options_status VARCHAR(20) NULL;        -- Shared | Selected
GO
IF COL_LENGTH('tbl_travel_requests', 'options_amount') IS NULL
    ALTER TABLE tbl_travel_requests ADD options_amount DECIMAL(12, 2) NULL;     -- amount confirmed at the Options step
GO
IF COL_LENGTH('tbl_travel_requests', 'options_policy_cap') IS NULL
    ALTER TABLE tbl_travel_requests ADD options_policy_cap DECIMAL(12, 2) NULL;
GO
IF COL_LENGTH('tbl_travel_requests', 'options_policy_basis') IS NULL
    ALTER TABLE tbl_travel_requests ADD options_policy_basis NVARCHAR(500) NULL;
GO
IF COL_LENGTH('tbl_travel_requests', 'options_deviation') IS NULL
    ALTER TABLE tbl_travel_requests ADD options_deviation BIT NULL;             -- 1 = above policy
GO
IF COL_LENGTH('tbl_travel_requests', 'options_not_eligible') IS NULL
    ALTER TABLE tbl_travel_requests ADD options_not_eligible BIT NULL;          -- 1 = grade not eligible
GO

-- 4. The four dedicated workflows -------------------------------------
DELETE FROM tbl_approval_workflow WHERE request_type IN ('Car', 'Train', 'Flight-Domestic', 'Flight-International');
GO
INSERT INTO tbl_approval_workflow (request_type, stage, step_order, approver_role) VALUES
    ('Car', 'Approval', 1, 'Manager'),
    ('Car', 'Approval', 2, 'HRAdmin'),
    ('Car', 'Deviation', 1, 'BusinessHead'),

    ('Train', 'Approval', 1, 'HROptions'),
    ('Train', 'Approval', 2, 'Manager'),
    ('Train', 'Approval', 3, 'HRAdmin'),
    ('Train', 'Deviation', 1, 'Manager'),

    ('Flight-Domestic', 'Approval', 1, 'Manager'),
    ('Flight-Domestic', 'Approval', 2, 'HROptions'),
    ('Flight-Domestic', 'Approval', 3, 'HRAdmin'),
    ('Flight-Domestic', 'Deviation', 1, 'BusinessHead'),

    ('Flight-International', 'Approval', 1, 'BusinessHead'),
    ('Flight-International', 'Approval', 2, 'CMD'),
    ('Flight-International', 'Approval', 3, 'HROptions'),
    ('Flight-International', 'Approval', 4, 'HRAdmin'),
    ('Flight-International', 'Deviation', 1, 'CMD');
GO

PRINT '043 applied: CMD + Admin / HR Options steps, travel options, quotation setting per type, dedicated workflows.';
GO
