-- ==========================================================
-- 031. Drop two tables the application no longer uses.
--
--   1. tbl_expense_settlements - the old single-row expense form
--      (POST /api/expenses). That API was never built; expenses now use
--      tbl_expense_claims / tbl_expense_claim_items /
--      tbl_expense_claim_bills / tbl_settlements.
--   2. tbl_approval_hierarchy_rules - the old fixed approval chains.
--      Approvals now follow the Main Admin's Approval Workflow
--      (tbl_approval_workflow, backend/utils/approvalWorkflow.js).
--
-- No code reads or writes either table. TAKE A BACKUP FIRST if you want
-- to keep their old rows.
--
-- Safe to re-run.
-- ==========================================================
USE travel_desk_db;
GO

IF OBJECT_ID('tbl_expense_settlements', 'U') IS NOT NULL
    DROP TABLE tbl_expense_settlements;
GO

IF OBJECT_ID('tbl_approval_hierarchy_rules', 'U') IS NOT NULL
    DROP TABLE tbl_approval_hierarchy_rules;
GO

PRINT '031 applied: dropped tbl_expense_settlements and tbl_approval_hierarchy_rules.';
GO
