-- ==========================================================
-- 049. Edit on every request: add forgotten travel later.
--
--   Until the first approval the requester edits the whole request.
--   After it, the request is locked and "Edit" only ADDS travel (Car /
--   Train / Flight / Hotel): each addition is a new request with its own
--   approval workflow, linked to the original one here.
--
--   tbl_travel_requests.parent_request_id - the original request
--   (always the first one, also when travel is added from an addition).
--
-- Run AFTER 048 and BEFORE deploying the backend that uses it.
-- Safe to re-run.
-- ==========================================================
USE travel_desk_db;
GO

IF COL_LENGTH('tbl_travel_requests', 'parent_request_id') IS NULL
    ALTER TABLE tbl_travel_requests ADD parent_request_id INT NULL
        CONSTRAINT FK_travel_requests_parent FOREIGN KEY REFERENCES tbl_travel_requests(request_id);
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_travel_requests_parent' AND object_id = OBJECT_ID('tbl_travel_requests'))
    CREATE INDEX IX_travel_requests_parent ON tbl_travel_requests (parent_request_id);
GO

PRINT '049 applied: travel can be added to an approved request (parent_request_id).';
GO
