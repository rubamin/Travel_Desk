-- ==========================================================
-- 037. Special approval workflows + stop / start e-mails.
--
--   tbl_approval_workflow_rule      - a Special workflow (Main Admin >
--       Approval Workflow > Special workflows) for one specific user,
--       post (designation), department or role, for some or all request
--       types. Most specific wins: User > Designation > Department > Role.
--       Everyone else keeps the normal workflow (tbl_approval_workflow).
--   tbl_approval_workflow_rule_step - its ordered Approval / Deviation
--       steps (a role, or approver_role 'SpecificUser' + approver_user_id).
--   tbl_email_template_status       - e-mails the Main Admin STOPPED
--       (Email Templates). No row = sending. Templates are never deleted.
--
-- See backend/utils/workflowRules.js and backend/utils/emailTemplates.
-- Run BEFORE deploying the backend that uses it. Safe to re-run.
-- ==========================================================
USE travel_desk_db;
GO

IF OBJECT_ID('tbl_approval_workflow_rule', 'U') IS NULL
BEGIN
    CREATE TABLE tbl_approval_workflow_rule (
        rule_id INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_approval_workflow_rule PRIMARY KEY,
        rule_name NVARCHAR(150) NOT NULL,
        match_type VARCHAR(20) NOT NULL
            CONSTRAINT CK_approval_workflow_rule_match CHECK (match_type IN ('User', 'Designation', 'Department', 'Role')),
        -- User: employee id; Designation / Department: the text; Role: role code
        match_value NVARCHAR(200) NOT NULL,
        -- Comma list (Car,Train,Flight-Domestic,Flight-International); NULL = all types
        request_types VARCHAR(200) NULL,
        is_active BIT NOT NULL CONSTRAINT DF_approval_workflow_rule_active DEFAULT 1,
        updated_by INT NULL,
        created_at DATETIME2(3) NOT NULL CONSTRAINT DF_approval_workflow_rule_created DEFAULT SYSUTCDATETIME(),
        updated_at DATETIME2(3) NOT NULL CONSTRAINT DF_approval_workflow_rule_updated DEFAULT SYSUTCDATETIME()
    );
END
GO

IF OBJECT_ID('tbl_approval_workflow_rule_step', 'U') IS NULL
BEGIN
    CREATE TABLE tbl_approval_workflow_rule_step (
        step_id INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_approval_workflow_rule_step PRIMARY KEY,
        rule_id INT NOT NULL CONSTRAINT FK_approval_workflow_rule_step_rule
            REFERENCES tbl_approval_workflow_rule(rule_id) ON DELETE CASCADE,
        stage VARCHAR(20) NOT NULL
            CONSTRAINT CK_approval_workflow_rule_step_stage CHECK (stage IN ('Approval', 'Deviation')),
        step_order INT NOT NULL,
        approver_role VARCHAR(30) NOT NULL,
        approver_user_id INT NULL
    );
    CREATE INDEX IX_approval_workflow_rule_step_rule ON tbl_approval_workflow_rule_step (rule_id, stage, step_order);
END
GO

IF OBJECT_ID('tbl_email_template_status', 'U') IS NULL
BEGIN
    CREATE TABLE tbl_email_template_status (
        template_key VARCHAR(60) NOT NULL CONSTRAINT PK_email_template_status PRIMARY KEY,
        is_enabled BIT NOT NULL CONSTRAINT DF_email_template_status_enabled DEFAULT 1,
        updated_by INT NULL,
        updated_at DATETIME2(3) NOT NULL CONSTRAINT DF_email_template_status_updated DEFAULT SYSUTCDATETIME()
    );
END
GO
