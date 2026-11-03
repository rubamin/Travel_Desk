-- ==========================================================
-- 022: Finance role + workflow, multi-service / multi-profit-center
--      mapping, Name as per Aadhaar, per-service start/end dates,
--      quotation policy-cap deviation (BH approval) and hotel
--      entitlement deviation on quotes / expense claims.
--
-- Safe to re-run (every change is guarded). Run it AFTER 021 on BOTH
-- a fresh install and an existing database. The backend expects these
-- columns — run this before deploying the new backend build.
-- ==========================================================
USE travel_desk_db;
GO

-- ---------- 1. Employee: Name as per Aadhaar (My Profile) ----------
IF COL_LENGTH('tbl_employees', 'name_as_per_aadhaar') IS NULL
    ALTER TABLE tbl_employees ADD name_as_per_aadhaar NVARCHAR(150) NULL;
GO

-- ---------- 2. New login role: Finance ----------
IF EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = 'CK_tbl_employees_role')
    ALTER TABLE tbl_employees DROP CONSTRAINT CK_tbl_employees_role;
GO
ALTER TABLE tbl_employees ADD CONSTRAINT CK_tbl_employees_role
    CHECK (role IN ('Employee', 'HOD', 'BusinessHead', 'HRAdmin', 'MainAdmin', 'Finance'));
GO

-- ---------- 3. Mapping: 'Finance' is a mapping type too ----------
-- A Finance mapping = "this Finance user handles expense claims for
-- this profit center" (or ALL). Same table, same one-active-owner-per-
-- (type, profit center) rule as the HR Admin service mappings.
IF EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = 'CK_hr_mapping_service_type')
    ALTER TABLE tbl_hr_admin_service_mapping DROP CONSTRAINT CK_hr_mapping_service_type;
GO
ALTER TABLE tbl_hr_admin_service_mapping ADD CONSTRAINT CK_hr_mapping_service_type
    CHECK (service_type IN ('Car', 'Train', 'Flight-Domestic', 'Flight-International', 'Hotel', 'Finance'));
GO

-- ---------- 4. Cars add-on: drop / end date-time ----------
-- Every service now carries its own start AND end (journeys: departure
-- / arrival, hotels: check-in / check-out, cars: pickup / drop). The
-- request-level trip_start_date / trip_end_date are calculated from them.
IF COL_LENGTH('tbl_travel_request_cars', 'drop_datetime') IS NULL
    ALTER TABLE tbl_travel_request_cars ADD drop_datetime DATETIME NULL;
GO

-- ---------- 5. Quotations: service, policy cap, BH deviation ----------
IF COL_LENGTH('tbl_quotations', 'service_type') IS NULL
    ALTER TABLE tbl_quotations ADD service_type VARCHAR(30) NULL; -- Car | Train | Flight | Hotel (set by HR, never by the vendor)
GO
IF COL_LENGTH('tbl_quotations', 'policy_cap') IS NULL
    ALTER TABLE tbl_quotations ADD policy_cap DECIMAL(12, 2) NULL;
GO
IF COL_LENGTH('tbl_quotations', 'deviation_reason') IS NULL
    ALTER TABLE tbl_quotations ADD deviation_reason NVARCHAR(500) NULL;
GO
IF COL_LENGTH('tbl_quotations', 'bh_action') IS NULL
    ALTER TABLE tbl_quotations ADD bh_action VARCHAR(20) NULL; -- Approved | Rejected
GO
IF COL_LENGTH('tbl_quotations', 'bh_action_by') IS NULL
    ALTER TABLE tbl_quotations ADD bh_action_by INT NULL;
GO
IF COL_LENGTH('tbl_quotations', 'bh_action_at') IS NULL
    ALTER TABLE tbl_quotations ADD bh_action_at DATETIME NULL;
GO
IF COL_LENGTH('tbl_quotations', 'bh_comment') IS NULL
    ALTER TABLE tbl_quotations ADD bh_comment NVARCHAR(500) NULL;
GO
IF EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = 'CK_quotations_status')
    ALTER TABLE tbl_quotations DROP CONSTRAINT CK_quotations_status;
GO
ALTER TABLE tbl_quotations ADD CONSTRAINT CK_quotations_status
    CHECK (quote_status IN ('Sent', 'Submitted', 'Pending BH Approval', 'Finalized', 'Rejected'));
GO
-- Existing rows: service = the request's mode.
UPDATE q SET q.service_type = r.trip_mode
FROM tbl_quotations q
INNER JOIN tbl_travel_requests r ON r.request_id = q.request_id
WHERE q.service_type IS NULL;
GO

-- ---------- 6. Expense claim items: hotel entitlement deviation ----------
IF COL_LENGTH('tbl_expense_claim_items', 'is_deviation') IS NULL
    ALTER TABLE tbl_expense_claim_items ADD is_deviation BIT NOT NULL CONSTRAINT DF_expense_items_is_deviation DEFAULT 0;
GO
IF COL_LENGTH('tbl_expense_claim_items', 'policy_cap') IS NULL
    ALTER TABLE tbl_expense_claim_items ADD policy_cap DECIMAL(12, 2) NULL;
GO
IF COL_LENGTH('tbl_expense_claim_items', 'deviation_reason') IS NULL
    ALTER TABLE tbl_expense_claim_items ADD deviation_reason NVARCHAR(500) NULL;
GO

-- ---------- 7. Expense claims: Finance workflow ----------
-- Draft -> Pending Manager -> Pending Finance -> Finance Approved -> Settled
--                                            \-> Rejected / back to Draft
IF COL_LENGTH('tbl_expense_claims', 'policy_deviation') IS NULL
    ALTER TABLE tbl_expense_claims ADD policy_deviation BIT NOT NULL CONSTRAINT DF_expense_claims_policy_deviation DEFAULT 0;
GO
IF COL_LENGTH('tbl_expense_claims', 'approved_amount') IS NULL
    ALTER TABLE tbl_expense_claims ADD approved_amount DECIMAL(10, 2) NULL;
GO
IF COL_LENGTH('tbl_expense_claims', 'finance_user_id') IS NULL
    ALTER TABLE tbl_expense_claims ADD finance_user_id INT NULL;
GO
IF COL_LENGTH('tbl_expense_claims', 'finance_approved_at') IS NULL
    ALTER TABLE tbl_expense_claims ADD finance_approved_at DATETIME NULL;
GO
IF COL_LENGTH('tbl_expense_claims', 'settled_at') IS NULL
    ALTER TABLE tbl_expense_claims ADD settled_at DATETIME NULL;
GO
IF EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = 'CK_expense_claims_status')
    ALTER TABLE tbl_expense_claims DROP CONSTRAINT CK_expense_claims_status;
GO
ALTER TABLE tbl_expense_claims ADD CONSTRAINT CK_expense_claims_status
    CHECK (status IN ('Draft', 'Pending Manager', 'Pending Finance', 'Finance Approved', 'Rejected', 'Settled'));
GO

-- ---------- 8. Settlements: payment details ----------
IF COL_LENGTH('tbl_settlements', 'payment_mode') IS NULL
    ALTER TABLE tbl_settlements ADD payment_mode VARCHAR(30) NULL; -- NEFT | Cash | Payroll | Cheque | Other
GO
IF COL_LENGTH('tbl_settlements', 'payment_reference') IS NULL
    ALTER TABLE tbl_settlements ADD payment_reference NVARCHAR(100) NULL;
GO
IF COL_LENGTH('tbl_settlements', 'payment_date') IS NULL
    ALTER TABLE tbl_settlements ADD payment_date DATE NULL;
GO
IF COL_LENGTH('tbl_settlements', 'settled_by_user_id') IS NULL
    ALTER TABLE tbl_settlements ADD settled_by_user_id INT NULL;
GO
IF COL_LENGTH('tbl_settlements', 'remarks') IS NULL
    ALTER TABLE tbl_settlements ADD remarks NVARCHAR(500) NULL;
GO

-- ---------- 9. Approval log: claim rows get their own claim_id ----------
-- Before 022, Manager/Finance decisions on an expense claim were written
-- with request_id = the CLAIM id, so they showed up on whichever travel
-- request happened to have that number. From now on request_id is the
-- travel request and claim_id is the claim.
IF COL_LENGTH('tbl_approval_log', 'claim_id') IS NULL
    ALTER TABLE tbl_approval_log ADD claim_id INT NULL;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_approval_log_claim')
    CREATE INDEX IX_approval_log_claim ON tbl_approval_log (claim_id, acted_at);
GO
-- Back-fill old claim rows. Finance rows only ever came from claims;
-- Manager rows from the travel approval chain are always 'Pending', so
-- a decided Manager row can only be a claim decision.
UPDATE al
SET al.claim_id = c.claim_id,
    al.request_id = c.request_id
FROM tbl_approval_log al
INNER JOIN tbl_expense_claims c ON c.claim_id = al.request_id
WHERE al.claim_id IS NULL
  AND (al.approval_level = 'Finance' OR (al.approval_level = 'Manager' AND al.action IN ('Approved', 'Rejected', 'NeedsMoreInfo')));
GO

PRINT '022 applied: Finance workflow, multi mapping, Aadhaar name, quote/hotel deviations.';
GO
