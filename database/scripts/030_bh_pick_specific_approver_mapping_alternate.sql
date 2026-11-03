-- ==========================================================
-- 030. Group Business Head pick, Specific User workflow step,
--      alternate user on Admin / HR / Finance mapping.
--
--   1. tbl_travel_requests.selected_business_head_id - Group Booking:
--      when a Business Head is one of the travelers, the requester picks
--      the Business Head who approves (backend/utils/approvalWorkflow.js:
--      resolveGroupApprovers).
--   2. tbl_approval_workflow.approver_user_id + role 'SpecificUser' - the
--      Main Admin can add one named person as a step of any Approval /
--      Deviation workflow. tbl_approval_log.approval_level gets the same
--      value.
--   3. tbl_mapping_delegation - one alternate user per mapped Admin / HR
--      or Finance user, for a From / To date range (e.g. leave). In that
--      range everything mapped to the user goes to the alternate
--      (backend/utils/mappingDelegation.js).
--
-- Safe to re-run.
-- ==========================================================
USE travel_desk_db;
GO

-- 1. Group Booking: Business Head picked by the requester.
IF COL_LENGTH('tbl_travel_requests', 'selected_business_head_id') IS NULL
    ALTER TABLE tbl_travel_requests ADD selected_business_head_id INT NULL;
GO

-- 2. Specific User workflow step.
IF COL_LENGTH('tbl_approval_workflow', 'approver_user_id') IS NULL
    ALTER TABLE tbl_approval_workflow ADD approver_user_id INT NULL;
GO
IF EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = 'CK_approval_workflow_role')
    ALTER TABLE tbl_approval_workflow DROP CONSTRAINT CK_approval_workflow_role;
GO
ALTER TABLE tbl_approval_workflow ADD CONSTRAINT CK_approval_workflow_role
    CHECK (approver_role IN ('HRAdmin', 'Manager', 'BusinessHead', 'SpecificUser'));
GO
IF EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = 'CK_approval_workflow_user')
    ALTER TABLE tbl_approval_workflow DROP CONSTRAINT CK_approval_workflow_user;
GO
ALTER TABLE tbl_approval_workflow ADD CONSTRAINT CK_approval_workflow_user
    CHECK ((approver_role = 'SpecificUser' AND approver_user_id IS NOT NULL)
        OR (approver_role <> 'SpecificUser' AND approver_user_id IS NULL));
GO

IF EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = 'CK_approval_log_level')
    ALTER TABLE tbl_approval_log DROP CONSTRAINT CK_approval_log_level;
GO
ALTER TABLE tbl_approval_log ADD CONSTRAINT CK_approval_log_level
    CHECK (approval_level IN ('Manager', 'BusinessHead', 'HRAdmin', 'Finance', 'TravelHead', 'MainAdmin', 'SpecificUser'));
GO

-- 3. Alternate user for a mapped Admin / HR or Finance user.
IF OBJECT_ID('tbl_mapping_delegation', 'U') IS NULL
BEGIN
    CREATE TABLE tbl_mapping_delegation (
        delegation_id INT IDENTITY(1,1) PRIMARY KEY,
        user_id INT NOT NULL,              -- the mapped user (e.g. on leave)
        delegate_user_id INT NOT NULL,     -- who handles their mappings meanwhile
        from_date DATE NOT NULL,
        to_date DATE NOT NULL,
        updated_by INT NULL,
        updated_at DATETIME NOT NULL DEFAULT GETUTCDATE(),
        CONSTRAINT FK_mapping_delegation_user FOREIGN KEY (user_id) REFERENCES tbl_employees(id),
        CONSTRAINT FK_mapping_delegation_delegate FOREIGN KEY (delegate_user_id) REFERENCES tbl_employees(id),
        CONSTRAINT UQ_mapping_delegation_user UNIQUE (user_id),
        CONSTRAINT CK_mapping_delegation_self CHECK (user_id <> delegate_user_id),
        CONSTRAINT CK_mapping_delegation_dates CHECK (from_date <= to_date)
    );
END
GO

PRINT '030 applied: group Business Head pick, Specific User workflow step, mapping alternate user.';
GO
