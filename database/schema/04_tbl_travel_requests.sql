-- ==========================================
-- 04. TRAVEL REQUESTS TABLE
-- ==========================================
USE travel_desk_db;
GO

CREATE TABLE tbl_travel_requests (
    request_id INT IDENTITY(1,1) PRIMARY KEY,
    booking_for VARCHAR(50) NOT NULL, -- Self, On Behalf Of, Visitor, Vendor
    requester_code VARCHAR(50) NOT NULL,
    target_employee_code VARCHAR(50) NULL, -- If On Behalf
    visitor_name VARCHAR(150) NULL, -- If Visitor
    visitor_mobile VARCHAR(10) NULL,
    trip_mode VARCHAR(50) NOT NULL, -- Flight, Train, Car
    -- Only meaningful when trip_mode = 'Flight'. Needed so HR Admin
    -- Service Mapping / resolveHRAdminsForRequest can route
    -- 'Flight-Domestic' vs 'Flight-International' separately.
    flight_scope VARCHAR(20) NULL, -- Domestic, International
    trip_type VARCHAR(50) NOT NULL, -- One-way, Round-trip, Multi-city
    from_city VARCHAR(100) NOT NULL,
    to_city VARCHAR(100) NOT NULL,
    departure_datetime DATETIME NOT NULL,
    arrival_datetime DATETIME NOT NULL,
    profit_center VARCHAR(100) NOT NULL,
    seat_preference VARCHAR(50) NULL,
    meal_preference VARCHAR(50) NULL,
    class_preference VARCHAR(50) DEFAULT 'Economy',
    frequent_flyer_number VARCHAR(100) NULL,
    train_age INT NULL,
    booking_name_aadhaar VARCHAR(150) NULL,
    budget_amount DECIMAL(10,2) NULL,
    visa_required BIT DEFAULT 0,
    advance_required BIT DEFAULT 0,
    passport_required BIT DEFAULT 0,
    hotel_required BIT DEFAULT 0,
    gift_required BIT DEFAULT 0,
    business_justification TEXT NOT NULL,
    attachment_path VARCHAR(255) NULL, -- legacy single-file column; see tbl_attachments for the current multi-file model
    -- Step 1 remarks: mandatory for On Behalf Of / Visitor bookings.
    remarks NVARCHAR(500) NULL,
    -- Reason & Purpose of Travel: mandatory on every submission
    -- (database/scripts/045_travel_purpose.sql). NULL on old rows / drafts.
    travel_purpose NVARCHAR(1000) NULL,
    -- Resolved HOD approver at submission time (from the requester's/
    -- target employee's hod_id). Snapshotted here so the "Approval
    -- Route" panel and downstream approval logic don't have to re-walk
    -- the employee hierarchy if it changes later.
    approver_user_id INT NULL,
    -- Pre-approved advance amount given to the traveler for this trip
    -- (stands in for International_PreApproval.AdvanceAmount, which
    -- doesn't exist yet). Used by the expense
    -- claim's Advance Given / Advance Used / Remaining Advance panel.
    advance_amount DECIMAL(10, 2) NULL,
    -- Set by backend/utils/policyValidation.js at submission time when
    -- the traveler's grade isn't eligible for the chosen RequestType,
    -- or budget_amount exceeds tbl_travel_policy.max_amount for their
    -- grade. Forces a mandatory BusinessHead approval step ahead of
    -- the normal HOD step — see approvalController.js: hodDecision
    -- refuses to act until that's logged.
    policy_deviation BIT NOT NULL DEFAULT 0,
    -- Free-text "Special Requirement" + its estimated cost, entered on
    -- the booking form (Step 4).
    special_requirement NVARCHAR(500) NULL,
    special_requirement_amount DECIMAL(10, 2) NULL,
    -- `status` below is now the single source of truth for the
    -- dashboard/list/view pages; these two are kept only so nothing
    -- that already reads them breaks, and are no longer written to by
    -- new code.
    approval_status VARCHAR(50) DEFAULT 'Pending Manager Approval',
    booking_status VARCHAR(50) DEFAULT 'Pending',
    -- Canonical lifecycle status. Edit/Delete are only permitted while
    -- a request is 'Draft' or 'Needs More Info', and only by its
    -- creator (enforced in backend/controllers/requestController.js).
    status VARCHAR(30) NOT NULL DEFAULT 'Draft',
    admin_routing_location VARCHAR(100) NULL, -- Surat, Vadodara, etc.
    assigned_admin VARCHAR(150) NULL,
    created_at DATETIME DEFAULT GETDATE(),
    CONSTRAINT CK_travel_requests_flight_scope CHECK (flight_scope IN ('Domestic', 'International') OR flight_scope IS NULL),
    CONSTRAINT FK_travel_requests_approver FOREIGN KEY (approver_user_id) REFERENCES tbl_employees(id),
    CONSTRAINT CK_travel_requests_status CHECK (status IN (
        'Draft', 'Pending HOD', 'HOD Approved', 'Pending HR', 'HR Approved',
        'Vendor Quotation Pending', 'Ticket Uploaded', 'Expense Pending',
        'Finance Approved', 'Settled', 'Closed', 'Rejected', 'Needs More Info'
    ))
);
GO
