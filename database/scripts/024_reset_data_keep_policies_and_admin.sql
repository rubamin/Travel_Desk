-- ==========================================================================
-- 024. RESET DATA — keep Travel Policy, Hotel Policy and ONE admin user
-- ==========================================================================
-- Deletes every row from every application table EXCEPT:
--   tbl_travel_policy          (Travel Policy)
--   tbl_hotel_budget_policy    (Hotel Policy)
--   tbl_grade_policy_mapping   (links employee grades to the two policies)
--   tbl_approval_workflow      (Approval Workflow set by Main Admin — from 025)
--   tbl_schema_flags           (migration bookkeeping — NOT business data;
--                               deleting it makes script 023 shift
--                               timestamps again on a re-run)
-- and keeps exactly one employee: sample.admin@gmail.com
--
-- TAKE A BACKUP FIRST. Everything runs in one transaction: if anything
-- fails, nothing is deleted.
-- ==========================================================================
USE travel_desk_db;
GO

SET NOCOUNT ON;
SET XACT_ABORT ON;

DECLARE @KeepEmail VARCHAR(150) = 'sample.admin@gmail.com';

IF NOT EXISTS (SELECT 1 FROM tbl_employees WHERE official_email = @KeepEmail)
BEGIN
    RAISERROR('Admin user %s not found in tbl_employees — nothing deleted.', 16, 1, @KeepEmail);
    RETURN;
END

BEGIN TRAN;

-- Child tables first, parents last, so no FK is ever violated.
DECLARE @Ordered TABLE (seq INT IDENTITY(1,1), tbl SYSNAME);
INSERT INTO @Ordered (tbl) VALUES
    ('tbl_expense_claim_bills'),
    ('tbl_settlements'),
    ('tbl_expense_claim_items'),
    ('tbl_expense_claims'),
    ('tbl_attachments'),
    ('tbl_visa_document_requests'),
    ('tbl_tickets'),
    ('tbl_quotations'),
    ('tbl_expense_settlements'),
    ('tbl_notifications'),
    ('tbl_approval_log'),
    ('tbl_audit_log'),
    ('tbl_travel_request_members'),
    ('tbl_travel_request_cars'),
    ('tbl_travel_request_hotel'),
    ('tbl_travel_request_journey'),
    ('tbl_travel_requests'),
    ('tbl_vendors'),
    ('tbl_push_subscriptions'),
    ('tbl_employee_saved_documents'),
    ('tbl_hr_admin_service_mapping'),
    ('tbl_approval_hierarchy_rules'),
    ('tbl_organization');

DECLARE @sql NVARCHAR(MAX) = N'';
SELECT @sql += N'DELETE FROM ' + QUOTENAME(tbl) + N'; PRINT ''Cleared ' + tbl + N''';' + CHAR(10)
FROM @Ordered
WHERE OBJECT_ID(tbl, 'U') IS NOT NULL
ORDER BY seq;
EXEC sp_executesql @sql;

-- Employees: break the manager / HOD / business-head links, then keep
-- only the admin.
UPDATE tbl_employees SET reporting_manager_id = NULL, hod_id = NULL, business_head_id = NULL;
DELETE FROM tbl_employees WHERE official_email <> @KeepEmail;
PRINT 'Employees left: ' + CAST((SELECT COUNT(*) FROM tbl_employees) AS VARCHAR(10));

-- New rows in the emptied tables start again from ID 1. (Only tables
-- that have ever had a row — reseeding a never-used table to 0 would
-- make its first ID 0.)
SET @sql = N'';
SELECT @sql += N'DBCC CHECKIDENT (' + QUOTENAME(o.tbl, '''') + N', RESEED, 0) WITH NO_INFOMSGS;' + CHAR(10)
FROM @Ordered o
JOIN sys.identity_columns ic ON ic.object_id = OBJECT_ID(o.tbl, 'U')
WHERE ic.last_value IS NOT NULL;
EXEC sp_executesql @sql;

COMMIT;
GO

-- Check: every table and its row count after the reset.
SELECT t.name AS table_name, SUM(p.rows) AS row_count
FROM sys.tables t
JOIN sys.partitions p ON p.object_id = t.object_id AND p.index_id IN (0, 1)
GROUP BY t.name
ORDER BY t.name;
GO
