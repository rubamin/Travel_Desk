-- ==========================================================
-- MASTER SCRIPT — run every file in the correct order
-- ==========================================================
-- This file is a guide/checklist, not a single executable script
-- (SSMS/sqlcmd :r includes are environment-specific). Run the files
-- below, in order, against your SQL Server instance:
--
--  schema/00_create_database.sql
--  schema/01_tbl_organization.sql
--  schema/02_tbl_employees.sql
--  schema/03_tbl_vendors.sql
--  schema/04_tbl_travel_requests.sql
--  schema/05_tbl_quotations.sql
--  schema/07_tbl_hr_admin_service_mapping.sql
--  schema/08_tbl_hotel_budget_policy.sql
--  schema/09_tbl_approval_log.sql
--  schema/10_tbl_audit_log.sql
--  schema/11_tbl_travel_request_journey.sql
--  schema/12_tbl_travel_request_hotel.sql
--  schema/13_tbl_notifications.sql
--  schema/14_tbl_attachments.sql
--  schema/15_tbl_tickets.sql
--  schema/16_tbl_expense_claims.sql
--  schema/17_tbl_expense_claim_items.sql
--  schema/18_tbl_expense_claim_bills.sql
--  schema/19_tbl_settlements.sql
--  schema/20_tbl_travel_policy.sql
--  schema/21_tbl_visa_document_requests.sql
--  schema/23_tbl_employee_saved_documents.sql
--
--  seed/01_tbl_organization.sql
--  seed/02_tbl_employees.sql
--  seed/03_tbl_vendors.sql
--  seed/04_tbl_travel_requests.sql
--  seed/05_tbl_quotations.sql
--  seed/07_tbl_hr_admin_service_mapping.sql
--  seed/08_tbl_hotel_budget_policy.sql
--  seed/09_tbl_approval_log.sql
--  seed/10_tbl_audit_log.sql
--
--  scripts/002_normalize_roles.sql        (canonical role strings + CHECK constraint)
--  scripts/003_seed_additional_roles.sql  (BusinessHead / MainAdmin test accounts)
--  scripts/004_link_employee_managers.sql (wires up reporting_manager_id/hod_id/business_head_id)
--
-- scripts/005-008 are UPGRADE migrations for a database created from an
-- EARLIER version of this project — skip them on a fresh install, since
-- schema/00-10 already reflect the current shape.
--
-- ----------------------------------------------------------
-- To run everything from sqlcmd in one shot (Windows/PowerShell
-- or any machine with sqlcmd installed), use the :r directive:
-- ----------------------------------------------------------
:r schema/00_create_database.sql
:r schema/01_tbl_organization.sql
:r schema/02_tbl_employees.sql
:r schema/03_tbl_vendors.sql
:r schema/04_tbl_travel_requests.sql
:r schema/05_tbl_quotations.sql
:r schema/07_tbl_hr_admin_service_mapping.sql
:r schema/08_tbl_hotel_budget_policy.sql
:r schema/09_tbl_approval_log.sql
:r schema/10_tbl_audit_log.sql
:r schema/11_tbl_travel_request_journey.sql
:r schema/12_tbl_travel_request_hotel.sql
:r schema/13_tbl_notifications.sql
:r schema/14_tbl_attachments.sql
:r schema/15_tbl_tickets.sql
:r schema/16_tbl_expense_claims.sql
:r schema/17_tbl_expense_claim_items.sql
:r schema/18_tbl_expense_claim_bills.sql
:r schema/19_tbl_settlements.sql
:r schema/20_tbl_travel_policy.sql
:r schema/21_tbl_visa_document_requests.sql
:r schema/23_tbl_employee_saved_documents.sql
:r schema/24_tbl_push_subscriptions.sql
:r schema/25_tbl_travel_request_members.sql
:r seed/20_tbl_travel_policy.sql
:r seed/01_tbl_organization.sql
:r seed/02_tbl_employees.sql
:r seed/03_tbl_vendors.sql
:r seed/04_tbl_travel_requests.sql
:r seed/05_tbl_quotations.sql
:r seed/07_tbl_hr_admin_service_mapping.sql
:r seed/08_tbl_hotel_budget_policy.sql
:r seed/09_tbl_approval_log.sql
:r seed/10_tbl_audit_log.sql
:r scripts/002_normalize_roles.sql
:r scripts/003_seed_additional_roles.sql
:r scripts/004_link_employee_managers.sql
:r scripts/014_add_password_reset_columns.sql
:r scripts/017_add_employee_saved_documents.sql
:r scripts/018_add_push_subscriptions.sql
:r scripts/019_add_group_booking_members.sql
:r scripts/020_add_group_member_travel_fields.sql
:r scripts/021_trip_dates_multi_hotel_cars_policy_masters.sql
:r scripts/022_finance_workflow_mapping_quote_hotel_deviation.sql
:r scripts/023_dob_booking_documents_ist_time.sql
:r scripts/024_remove_hod_reporting_manager_approval.sql
:r scripts/025_profit_center_4digit_dynamic_workflow.sql
:r scripts/026_remove_hod_everywhere.sql
:r scripts/027_ticket_amount_policy_deviation.sql
:r scripts/028_hr_booking_inside_workflow.sql
:r scripts/029_secure_login.sql
:r scripts/030_bh_pick_specific_approver_mapping_alternate.sql
:r scripts/033_leave_based_alternate.sql
:r scripts/034_optional_employee_mobile.sql
:r scripts/035_password_expiry_and_account_lockout.sql
:r scripts/036_email_templates.sql
:r scripts/037_workflow_rules_email_status.sql
GO
