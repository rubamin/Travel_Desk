-- ==========================================================
-- 047. One approval workflow PER SERVICE of a request, running in parallel.
--
--   A request can carry several services: its main mode (Car / Train /
--   Flight-Domestic / Flight-International) + Hotel (Hotel Required) +
--   add-on Car(s). Until now the whole request followed ONE chain (the
--   main mode's workflow, with the Hotel steps merged in). Now every
--   service follows the workflow of ITS OWN tab on the Approval Workflow
--   screen, side by side, e.g. a Train + Car request:
--       Train : Admin / HR Options -> Reporting Manager -> Admin / HR Booking
--       Car   : Admin / HR Booking -> Business Head
--   Each service is approved / rejected / sent back on its own:
--     - Reject     -> only that service stops (the request is Rejected
--                     only when every service is rejected).
--     - Send back  -> only that service waits for the requester's reply;
--                     the requester resubmits that service and its
--                     workflow starts again.
--     - Tickets    -> visible to the traveler once EVERY (not rejected)
--                     service is fully approved.
--
--   1. tbl_request_service_tracks - one row per service of a request:
--      where that service's workflow stands (status, open step, who it
--      waits on) and its own Travel Options amount / policy check.
--   2. tbl_approval_log.service_type - which service's workflow a step
--      belongs to.
--   3. tbl_travel_option_messages.service_type - travel options shared /
--      chosen per service.
--   4. Requests already in the workflow keep going: their open steps are
--      moved to a track of the request's main service, which also covers
--      the hotel / car of that request (as before).
--
-- Run AFTER 046 and BEFORE deploying the backend that uses it.
-- Safe to re-run.
-- ==========================================================
USE travel_desk_db;
GO

-- 1. Service tracks -------------------------------------------------------
IF OBJECT_ID('tbl_request_service_tracks', 'U') IS NULL
BEGIN
    CREATE TABLE tbl_request_service_tracks (
        track_id               INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_request_service_tracks PRIMARY KEY,
        request_id             INT NOT NULL,
        service_type           VARCHAR(30) NOT NULL,     -- Car / Train / Flight-Domestic / Flight-International / Hotel
        track_status           VARCHAR(30) NOT NULL,     -- Pending Manager | Pending HR | Needs More Info | Rejected | Approved
        current_approval_level VARCHAR(30) NULL,         -- open step's role (Manager, HRAdmin, HROptions, ...)
        approver_user_id       INT NULL,                 -- who the open (non Admin / HR) step waits on
        current_step_since     DATETIME NULL,
        options_status         VARCHAR(20) NULL,         -- Shared | Selected
        options_amount         DECIMAL(12, 2) NULL,
        options_policy_cap     DECIMAL(12, 2) NULL,
        options_policy_basis   NVARCHAR(500) NULL,
        options_deviation      BIT NULL,
        options_not_eligible   BIT NULL,
        sent_back_comment      NVARCHAR(1000) NULL,      -- why it was sent back (Needs More Info)
        created_at             DATETIME NOT NULL CONSTRAINT DF_request_service_tracks_created DEFAULT GETUTCDATE(),
        updated_at             DATETIME NOT NULL CONSTRAINT DF_request_service_tracks_updated DEFAULT GETUTCDATE(),
        CONSTRAINT UQ_request_service_tracks UNIQUE (request_id, service_type),
        CONSTRAINT CK_request_service_tracks_status
            CHECK (track_status IN ('Pending Manager', 'Pending HR', 'Needs More Info', 'Rejected', 'Approved'))
    );
    CREATE INDEX IX_request_service_tracks_approver ON tbl_request_service_tracks (approver_user_id, track_status);
END
GO

-- 2. Service of each approval step ----------------------------------------
IF COL_LENGTH('tbl_approval_log', 'service_type') IS NULL
    ALTER TABLE tbl_approval_log ADD service_type VARCHAR(30) NULL;
GO

-- 3. Service of each travel option message ----------------------------------
IF OBJECT_ID('tbl_travel_option_messages', 'U') IS NOT NULL AND COL_LENGTH('tbl_travel_option_messages', 'service_type') IS NULL
    ALTER TABLE tbl_travel_option_messages ADD service_type VARCHAR(30) NULL;
GO

-- 4. Requests already in the workflow ---------------------------------------
--    Main service of each request.
;WITH main AS (
    SELECT tr.request_id,
           CASE WHEN tr.trip_mode = 'Flight'
                THEN CASE WHEN tr.flight_scope = 'International' THEN 'Flight-International' ELSE 'Flight-Domestic' END
                ELSE tr.trip_mode END AS service_type
    FROM tbl_travel_requests tr
    WHERE tr.status IN ('Pending Manager', 'Pending HR', 'Needs More Info')
)
INSERT INTO tbl_request_service_tracks (
    request_id, service_type, track_status, current_approval_level, approver_user_id, current_step_since,
    options_status, options_amount, options_policy_cap, options_policy_basis, options_deviation, options_not_eligible)
SELECT tr.request_id, m.service_type, tr.status,
       CASE WHEN tr.status = 'Needs More Info' THEN NULL ELSE tr.current_approval_level END,
       CASE WHEN tr.status = 'Pending Manager' THEN tr.approver_user_id END,
       tr.current_step_since,
       tr.options_status, tr.options_amount, tr.options_policy_cap, tr.options_policy_basis, tr.options_deviation, tr.options_not_eligible
FROM tbl_travel_requests tr
INNER JOIN main m ON m.request_id = tr.request_id
WHERE m.service_type IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM tbl_request_service_tracks t WHERE t.request_id = tr.request_id);
GO

UPDATE al SET al.service_type = t.service_type
FROM tbl_approval_log al
INNER JOIN tbl_request_service_tracks t ON t.request_id = al.request_id
WHERE al.claim_id IS NULL AND al.service_type IS NULL
  AND (SELECT COUNT(*) FROM tbl_request_service_tracks t2 WHERE t2.request_id = al.request_id) = 1;
GO

IF OBJECT_ID('tbl_travel_option_messages', 'U') IS NOT NULL
    EXEC('UPDATE m SET m.service_type = t.service_type
          FROM tbl_travel_option_messages m
          INNER JOIN tbl_request_service_tracks t ON t.request_id = m.request_id
          WHERE m.service_type IS NULL
            AND (SELECT COUNT(*) FROM tbl_request_service_tracks t2 WHERE t2.request_id = m.request_id) = 1');
GO

PRINT '047 applied: one approval workflow per service of a request (tbl_request_service_tracks).';
GO
